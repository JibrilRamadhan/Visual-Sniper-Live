import { SoundEngine } from './audio.js';
import { getClientNormCoords, isPointInHotspot, traceHotspotPath, sizeCanvasToStage, loadImageWithFallback, drawSceneBlueprint } from './assets.js';

const DRAFT_KEY = 'vsniper_editor_draft_v1';
const HANDLE_CURSORS = {
  nw: 'nwse-resize', se: 'nwse-resize',
  ne: 'nesw-resize', sw: 'nesw-resize',
  n: 'ns-resize', s: 'ns-resize',
  e: 'ew-resize', w: 'ew-resize',
  rot: 'grab'
};

class HotspotEditor {
  constructor() {
    this.sound = new SoundEngine();
    this.themes = [];
    this.themeIdx = 0;
    this.selectedIdx = -1;
    this.sceneAsset = { img: null, loaded: false, src: null };
    this.fileHandle = null;

    this.tool = 'box'; // 'box' | 'poly'
    this.polyDraft = [];

    this.mode = 'none'; // 'none' | 'create' | 'move' | 'resize' | 'rotate' | 'move_vertex' | 'move_curve' | 'move_poly'
    this.activeHandle = null;
    this.activeVertexIdx = -1;
    this.dragStart = null;
    this.dragCurr = null;
    this.origBox = null;
    this.origPoints = null;

    this.stageBox = document.getElementById('editor-stage-box');
    this.sceneImgEl = document.getElementById('editor-scene-img');
    this.canvas = document.getElementById('editor-canvas');
    this.ctx = this.canvas.getContext('2d');

    this.init();
  }

  async init() {
    const res = await fetch('data/themes.json');
    const data = await res.json();
    this.themes = data.themes;

    try {
      const draft = localStorage.getItem(DRAFT_KEY);
      if (draft) {
        const parsed = JSON.parse(draft);
        if (Array.isArray(parsed.themes)) this.themes = parsed.themes;
      }
    } catch (e) {}

    this.populateThemeSelect();
    await this.selectTheme(0);
    this.bindEvents();
    sizeCanvasToStage(this.canvas, this.stageBox);
    this.draw();
  }

  saveDraft() {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ themes: this.themes }));
      const el = document.getElementById('ed-save-status');
      el.textContent = 'Draft saved';
      clearTimeout(this.saveBadgeTimer);
      this.saveBadgeTimer = setTimeout(() => { el.textContent = ''; }, 1800);
    } catch (e) {}
  }

  populateThemeSelect() {
    const sel = document.getElementById('ed-theme-sel');
    sel.innerHTML = this.themes.map((t, i) => `<option value="${i}">${t.name}</option>`).join('');
  }

  async selectTheme(idx) {
    this.themeIdx = idx;
    this.selectedIdx = this.themes[idx].hotspots.length > 0 ? 0 : -1;
    this.polyDraft = [];
    this.sceneAsset = await loadImageWithFallback(this.themes[idx].scene);
    if (this.sceneAsset.loaded) {
      this.sceneImgEl.src = this.sceneAsset.src;
      this.sceneImgEl.style.display = 'block';
    } else {
      this.sceneImgEl.style.display = 'none';
    }
    this.renderSidebar();
    sizeCanvasToStage(this.canvas, this.stageBox);
    this.draw();
  }

  setTool(tool) {
    this.tool = tool;
    this.polyDraft = [];
    this.mode = 'none';
    document.getElementById('ed-tool-box').className = `btn ${tool === 'box' ? 'btn-gold' : 'btn-ghost'}`;
    document.getElementById('ed-tool-poly').className = `btn ${tool === 'poly' ? 'btn-gold' : 'btn-ghost'}`;
    document.getElementById('ed-hint').textContent = tool === 'poly'
      ? 'Klik titik mengelilingi benda → klik titik awal (hijau) / Enter untuk tutup. Tarik titik tengah garis untuk melengkungkan garis!'
      : 'Klik kotak untuk geser, tarik sudutnya untuk ubah ukuran, tarik titik biru atas untuk rotate, atau drag area kosong untuk buat kotak baru.';
    this.updatePolyActions();
    this.draw();
  }

  updatePolyActions() {
    document.getElementById('poly-actions').style.display = this.polyDraft.length > 0 ? 'flex' : 'none';
  }

  finishPolygon() {
    if (this.polyDraft.length < 3) return;
    const xs = this.polyDraft.map((p) => p.x);
    const ys = this.polyDraft.map((p) => p.y);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const list = this.themes[this.themeIdx].hotspots;
    const n = list.length + 1;

    list.push({
      id: `item_${n}`,
      word: `Item ${n}`,
      indonesian: '',
      sentence: '',
      cloze: '',
      x: Number(minX.toFixed(3)),
      y: Number(minY.toFixed(3)),
      w: Number(Math.max(0.02, Math.max(...xs) - minX).toFixed(3)),
      h: Number(Math.max(0.02, Math.max(...ys) - minY).toFixed(3)),
      points: this.polyDraft.map((p) => ({ x: Number(p.x.toFixed(3)), y: Number(p.y.toFixed(3)) }))
    });
    this.polyDraft = [];
    this.selectedIdx = list.length - 1;
    this.updatePolyActions();
    this.renderSidebar();
    this.saveDraft();
    this.draw();
  }

  toBoxLocalPx(pt, hs) {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const cx = (hs.x + hs.w / 2) * w;
    const cy = (hs.y + hs.h / 2) * h;
    const dx = pt.x * w - cx;
    const dy = pt.y * h - cy;
    const rad = -((hs.rot || 0) * Math.PI) / 180;
    return {
      x: dx * Math.cos(rad) - dy * Math.sin(rad),
      y: dx * Math.sin(rad) + dy * Math.cos(rad)
    };
  }

  getLocalHandlesPx(hs) {
    const hw = (hs.w * this.canvas.width) / 2;
    const hh = (hs.h * this.canvas.height) / 2;
    return [
      { id: 'rot', x: 0, y: -hh - 22 },
      { id: 'nw', x: -hw, y: -hh },
      { id: 'n', x: 0, y: -hh },
      { id: 'ne', x: hw, y: -hh },
      { id: 'e', x: hw, y: 0 },
      { id: 'se', x: hw, y: hh },
      { id: 's', x: 0, y: hh },
      { id: 'sw', x: -hw, y: hh },
      { id: 'w', x: -hw, y: 0 }
    ];
  }

  hitTestHandle(pt, hs) {
    if (!hs || (Array.isArray(hs.points) && hs.points.length >= 3)) return null;
    const local = this.toBoxLocalPx(pt, hs);
    for (const h of this.getLocalHandlesPx(hs)) {
      if (Math.hypot(local.x - h.x, local.y - h.y) <= 11) return h.id;
    }
    return null;
  }

  getEdgeMidpoint(pts, i) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    if (a.cp) {
      // Point on quadratic Bezier at t=0.5
      return {
        x: 0.25 * a.x + 0.5 * a.cp.x + 0.25 * b.x,
        y: 0.25 * a.y + 0.5 * a.cp.y + 0.25 * b.y
      };
    }
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  hitTestPolyVertex(pt, hs) {
    if (!hs || !Array.isArray(hs.points)) return -1;
    const w = this.canvas.width;
    const h = this.canvas.height;
    for (let i = 0; i < hs.points.length; i++) {
      const p = hs.points[i];
      if (Math.hypot((pt.x - p.x) * w, (pt.y - p.y) * h) <= 11) return i;
    }
    return -1;
  }

  hitTestPolyCurveHandle(pt, hs) {
    if (!hs || !Array.isArray(hs.points)) return -1;
    const w = this.canvas.width;
    const h = this.canvas.height;
    for (let i = 0; i < hs.points.length; i++) {
      const mid = this.getEdgeMidpoint(hs.points, i);
      if (Math.hypot((pt.x - mid.x) * w, (pt.y - mid.y) * h) <= 11) return i;
    }
    return -1;
  }

  hitTestBox(pt) {
    const list = this.themes[this.themeIdx]?.hotspots || [];
    if (this.selectedIdx >= 0 && list[this.selectedIdx]) {
      if (isPointInHotspot(pt.x, pt.y, list[this.selectedIdx], 0)) return this.selectedIdx;
    }
    for (let i = list.length - 1; i >= 0; i--) {
      if (isPointInHotspot(pt.x, pt.y, list[i], 0)) return i;
    }
    return -1;
  }

  syncPolyBBox(hs) {
    if (!Array.isArray(hs.points) || hs.points.length < 3) return;
    const xs = hs.points.map((p) => p.x);
    const ys = hs.points.map((p) => p.y);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    hs.x = Number(minX.toFixed(3));
    hs.y = Number(minY.toFixed(3));
    hs.w = Number(Math.max(0.02, Math.max(...xs) - minX).toFixed(3));
    hs.h = Number(Math.max(0.02, Math.max(...ys) - minY).toFixed(3));
    this.syncNumericFields(hs);
  }

  async saveToFile() {
    const json = JSON.stringify({ themes: this.themes }, null, 2);
    if (window.showSaveFilePicker) {
      try {
        if (!this.fileHandle) {
          this.fileHandle = await window.showSaveFilePicker({
            suggestedName: 'themes.json',
            types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }]
          });
        }
        const writable = await this.fileHandle.createWritable();
        await writable.write(json);
        await writable.close();
        document.getElementById('ed-save-status').textContent = 'Saved to file!';
        return;
      } catch (e) {
        if (e.name === 'AbortError') return;
      }
    }
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'themes.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  bindEvents() {
    window.addEventListener('resize', () => {
      sizeCanvasToStage(this.canvas, this.stageBox);
      this.draw();
    });

    document.getElementById('ed-tool-box').addEventListener('click', () => this.setTool('box'));
    document.getElementById('ed-tool-poly').addEventListener('click', () => this.setTool('poly'));
    document.getElementById('ed-poly-finish').addEventListener('click', () => this.finishPolygon());
    document.getElementById('ed-poly-cancel').addEventListener('click', () => {
      this.polyDraft = [];
      this.updatePolyActions();
      this.draw();
    });

    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.key === 'Enter' && this.polyDraft.length >= 3) {
        e.preventDefault();
        this.finishPolygon();
      } else if (e.key === 'Escape' && this.polyDraft.length > 0) {
        this.polyDraft = [];
        this.updatePolyActions();
        this.draw();
      } else if (e.key === 'Backspace' && this.polyDraft.length > 0) {
        e.preventDefault();
        this.polyDraft.pop();
        this.updatePolyActions();
        this.draw();
      }
    });

    document.getElementById('ed-theme-sel').addEventListener('change', (e) => {
      this.selectTheme(Number(e.target.value));
    });

    document.getElementById('ed-file-img').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        this.sceneAsset = { img, loaded: true, src: url };
        this.sceneImgEl.src = url;
        this.sceneImgEl.style.display = 'block';
        sizeCanvasToStage(this.canvas, this.stageBox);
        this.draw();
      };
      img.src = url;
    });

    document.getElementById('ed-file-json').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const txt = await file.text();
      const parsed = JSON.parse(txt);
      if (Array.isArray(parsed.themes)) {
        this.themes = parsed.themes;
        this.populateThemeSelect();
        await this.selectTheme(0);
        this.saveDraft();
      }
    });

    document.getElementById('ed-copy-json').addEventListener('click', async () => {
      const json = JSON.stringify({ themes: this.themes }, null, 2);
      await navigator.clipboard.writeText(json);
      document.getElementById('ed-save-status').textContent = 'Copied!';
    });

    document.getElementById('ed-save-file').addEventListener('click', () => this.saveToFile());

    ['f-id', 'f-word', 'f-id-meaning', 'f-sentence', 'f-gtopic', 'f-ctx', 'f-gq', 'f-opt0', 'f-opt1', 'f-opt2', 'f-gans', 'f-gexp', 'f-x', 'f-y', 'f-w', 'f-h', 'f-rot'].forEach((fid) => {
      document.getElementById(fid).addEventListener('input', () => this.syncFormToHotspot());
    });

    document.getElementById('ed-speak').addEventListener('click', () => {
      const hs = this.getSelectedHotspot();
      if (hs && hs.word) this.sound.speakWord(hs.word);
    });

    document.getElementById('ed-delete').addEventListener('click', () => {
      if (this.selectedIdx < 0) return;
      this.themes[this.themeIdx].hotspots.splice(this.selectedIdx, 1);
      this.selectedIdx = Math.min(this.selectedIdx, this.themes[this.themeIdx].hotspots.length - 1);
      this.renderSidebar();
      this.saveDraft();
      this.draw();
    });

    this.stageBox.addEventListener('dblclick', (e) => {
      const pt = getClientNormCoords(e.clientX, e.clientY, this.stageBox);
      const selHs = this.getSelectedHotspot();
      const cIdx = this.hitTestPolyCurveHandle(pt, selHs);
      if (cIdx >= 0 && selHs.points[cIdx].cp) {
        delete selHs.points[cIdx].cp;
        this.saveDraft();
        this.draw();
      }
    });

    this.stageBox.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const pt = getClientNormCoords(e.clientX, e.clientY, this.stageBox);
      this.dragStart = pt;
      this.dragCurr = pt;

      const selHs = this.getSelectedHotspot();
      if (this.polyDraft.length === 0) {
        const vIdx = this.hitTestPolyVertex(pt, selHs);
        if (vIdx >= 0) {
          this.mode = 'move_vertex';
          this.activeVertexIdx = vIdx;
          return;
        }
        const cIdx = this.hitTestPolyCurveHandle(pt, selHs);
        if (cIdx >= 0) {
          this.mode = 'move_curve';
          this.activeVertexIdx = cIdx;
          return;
        }
      }

      if (this.tool === 'poly') {
        if (this.polyDraft.length >= 3) {
          const p0 = this.polyDraft[0];
          const distPx = Math.hypot((pt.x - p0.x) * this.canvas.width, (pt.y - p0.y) * this.canvas.height);
          if (distPx <= 14) {
            this.finishPolygon();
            return;
          }
        }
        this.polyDraft.push({ x: Number(pt.x.toFixed(3)), y: Number(pt.y.toFixed(3)) });
        this.updatePolyActions();
        this.draw();
        return;
      }

      const handle = this.hitTestHandle(pt, selHs);
      if (handle === 'rot') {
        this.mode = 'rotate';
        this.activeHandle = 'rot';
        this.origBox = { ...selHs };
        this.stageBox.style.cursor = 'grabbing';
        return;
      }
      if (handle) {
        this.mode = 'resize';
        this.activeHandle = handle;
        this.origBox = { ...selHs };
        return;
      }

      const hitIdx = this.hitTestBox(pt);
      if (hitIdx >= 0) {
        this.selectedIdx = hitIdx;
        const targetHs = this.themes[this.themeIdx].hotspots[hitIdx];
        if (Array.isArray(targetHs.points) && targetHs.points.length >= 3) {
          this.mode = 'move_poly';
          this.origPoints = targetHs.points.map((p) => ({ x: p.x, y: p.y, cp: p.cp ? { ...p.cp } : undefined }));
        } else {
          this.mode = 'move';
          this.origBox = { ...targetHs };
        }
        this.renderSidebar();
        this.draw();
        return;
      }

      this.mode = 'create';
    });

    window.addEventListener('pointermove', (e) => {
      const pt = getClientNormCoords(e.clientX, e.clientY, this.stageBox);
      this.dragCurr = pt;

      if (this.mode === 'none') {
        if (this.tool === 'poly' && this.polyDraft.length > 0) {
          this.stageBox.style.cursor = 'crosshair';
          this.draw();
          return;
        }
        const selHs = this.getSelectedHotspot();
        if (this.hitTestPolyVertex(pt, selHs) >= 0 || this.hitTestPolyCurveHandle(pt, selHs) >= 0) {
          this.stageBox.style.cursor = 'grab';
        } else {
          const h = this.hitTestHandle(pt, selHs);
          if (h) this.stageBox.style.cursor = HANDLE_CURSORS[h];
          else if (this.hitTestBox(pt) >= 0) this.stageBox.style.cursor = 'move';
          else this.stageBox.style.cursor = 'crosshair';
        }
        return;
      }

      const hs = this.getSelectedHotspot();

      if (this.mode === 'move_vertex' && hs && Array.isArray(hs.points)) {
        hs.points[this.activeVertexIdx].x = Number(pt.x.toFixed(3));
        hs.points[this.activeVertexIdx].y = Number(pt.y.toFixed(3));
        this.syncPolyBBox(hs);
      } else if (this.mode === 'move_curve' && hs && Array.isArray(hs.points)) {
        // Compute Bezier control point so the midpoint of the curve passes through pointer `pt`
        const a = hs.points[this.activeVertexIdx];
        const b = hs.points[(this.activeVertexIdx + 1) % hs.points.length];
        hs.points[this.activeVertexIdx].cp = {
          x: Number((2 * pt.x - 0.5 * (a.x + b.x)).toFixed(3)),
          y: Number((2 * pt.y - 0.5 * (a.y + b.y)).toFixed(3))
        };
      } else if (this.mode === 'move_poly' && hs && this.origPoints) {
        const dx = pt.x - this.dragStart.x;
        const dy = pt.y - this.dragStart.y;
        hs.points = this.origPoints.map((p) => {
          const out = {
            x: Number(Math.max(0, Math.min(1, p.x + dx)).toFixed(3)),
            y: Number(Math.max(0, Math.min(1, p.y + dy)).toFixed(3))
          };
          if (p.cp) {
            out.cp = {
              x: Number(Math.max(0, Math.min(1, p.cp.x + dx)).toFixed(3)),
              y: Number(Math.max(0, Math.min(1, p.cp.y + dy)).toFixed(3))
            };
          }
          return out;
        });
        this.syncPolyBBox(hs);
      } else if (this.mode === 'rotate' && hs && this.origBox) {
        const w = this.canvas.width;
        const h = this.canvas.height;
        const cx = (hs.x + hs.w / 2) * w;
        const cy = (hs.y + hs.h / 2) * h;
        const angRad = Math.atan2(pt.y * h - cy, pt.x * w - cx);
        let deg = Math.round((angRad * 180) / Math.PI) + 90;
        if (deg > 180) deg -= 360;
        if (deg < -180) deg += 360;
        hs.rot = deg;
        this.syncNumericFields(hs);
      } else if (this.mode === 'move' && hs && this.origBox) {
        const dx = pt.x - this.dragStart.x;
        const dy = pt.y - this.dragStart.y;
        hs.x = Number(Math.max(0, Math.min(1 - hs.w, this.origBox.x + dx)).toFixed(3));
        hs.y = Number(Math.max(0, Math.min(1 - hs.h, this.origBox.y + dy)).toFixed(3));
        this.syncNumericFields(hs);
      } else if (this.mode === 'resize' && hs && this.origBox) {
        const minSize = 0.02;
        const localPt = this.toBoxLocalPx(pt, this.origBox);
        const origW = this.origBox.w * this.canvas.width;
        const origH = this.origBox.h * this.canvas.height;
        let left = -origW / 2;
        let right = origW / 2;
        let top = -origH / 2;
        let bottom = origH / 2;

        if (this.activeHandle.includes('w')) left = Math.min(right - minSize * this.canvas.width, localPt.x);
        if (this.activeHandle.includes('e')) right = Math.max(left + minSize * this.canvas.width, localPt.x);
        if (this.activeHandle.includes('n')) top = Math.min(bottom - minSize * this.canvas.height, localPt.y);
        if (this.activeHandle.includes('s')) bottom = Math.max(top + minSize * this.canvas.height, localPt.y);

        const newW = (right - left) / this.canvas.width;
        const newH = (bottom - top) / this.canvas.height;
        const localCenterX = (left + right) / 2;
        const localCenterY = (top + bottom) / 2;
        const rad = ((this.origBox.rot || 0) * Math.PI) / 180;
        const dx = (localCenterX * Math.cos(rad) - localCenterY * Math.sin(rad)) / this.canvas.width;
        const dy = (localCenterX * Math.sin(rad) + localCenterY * Math.cos(rad)) / this.canvas.height;
        const origCx = this.origBox.x + this.origBox.w / 2;
        const origCy = this.origBox.y + this.origBox.h / 2;

        hs.x = Number(Math.max(0, Math.min(1 - newW, origCx + dx - newW / 2)).toFixed(3));
        hs.y = Number(Math.max(0, Math.min(1 - newH, origCy + dy - newH / 2)).toFixed(3));
        hs.w = Number(Math.min(1, newW).toFixed(3));
        hs.h = Number(Math.min(1, newH).toFixed(3));
        this.syncNumericFields(hs);
      }

      this.draw();
    });

    window.addEventListener('pointerup', () => {
      if (this.mode === 'none') return;

      if (this.mode === 'create' && this.dragStart && this.dragCurr) {
        const x = Math.min(this.dragStart.x, this.dragCurr.x);
        const y = Math.min(this.dragStart.y, this.dragCurr.y);
        const w = Math.abs(this.dragCurr.x - this.dragStart.x);
        const h = Math.abs(this.dragCurr.y - this.dragStart.y);

        if (w > 0.015 && h > 0.015) {
          const list = this.themes[this.themeIdx].hotspots;
          const n = list.length + 1;
          list.push({
            id: `item_${n}`,
            word: `Item ${n}`,
            indonesian: '',
            sentence: '',
            cloze: '',
            x: Number(x.toFixed(3)),
            y: Number(y.toFixed(3)),
            w: Number(w.toFixed(3)),
            h: Number(h.toFixed(3)),
            rot: 0
          });
          this.selectedIdx = list.length - 1;
          this.renderSidebar();
        }
      } else {
        this.renderListOnly();
      }

      this.saveDraft();
      this.mode = 'none';
      this.activeHandle = null;
      this.activeVertexIdx = -1;
      this.origBox = null;
      this.origPoints = null;
      this.stageBox.style.cursor = 'crosshair';
      this.draw();
    });
  }

  getSelectedHotspot() {
    return this.themes[this.themeIdx]?.hotspots[this.selectedIdx] || null;
  }

  syncNumericFields(hs) {
    document.getElementById('f-x').value = hs.x;
    document.getElementById('f-y').value = hs.y;
    document.getElementById('f-w').value = hs.w;
    document.getElementById('f-h').value = hs.h;
    document.getElementById('f-rot').value = hs.rot || 0;
  }

  syncFormToHotspot() {
    const hs = this.getSelectedHotspot();
    if (!hs) return;
    hs.id = document.getElementById('f-id').value.trim();
    hs.word = document.getElementById('f-word').value;
    hs.indonesian = document.getElementById('f-id-meaning').value;
    hs.sentence = document.getElementById('f-sentence').value;
    hs.grammarTopic = document.getElementById('f-gtopic').value;
    hs.contextPrompt = document.getElementById('f-ctx').value;
    hs.grammarQuestion = document.getElementById('f-gq').value;
    hs.grammarOptions = [
      document.getElementById('f-opt0').value,
      document.getElementById('f-opt1').value,
      document.getElementById('f-opt2').value
    ];
    hs.grammarAnswerIndex = Number(document.getElementById('f-gans').value) || 0;
    hs.grammarExplanation = document.getElementById('f-gexp').value;

    const nx = Number(document.getElementById('f-x').value);
    const ny = Number(document.getElementById('f-y').value);
    const nw = Number(document.getElementById('f-w').value);
    const nh = Number(document.getElementById('f-h').value);
    const nr = Number(document.getElementById('f-rot').value);
    if (!Number.isNaN(nx)) hs.x = Math.max(0, Math.min(1, nx));
    if (!Number.isNaN(ny)) hs.y = Math.max(0, Math.min(1, ny));
    if (!Number.isNaN(nw)) hs.w = Math.max(0.01, Math.min(1, nw));
    if (!Number.isNaN(nh)) hs.h = Math.max(0.01, Math.min(1, nh));
    if (!Number.isNaN(nr)) hs.rot = Math.max(-180, Math.min(180, nr));

    this.renderListOnly();
    this.saveDraft();
    this.draw();
  }

  renderListOnly() {
    const list = this.themes[this.themeIdx].hotspots;
    document.getElementById('ed-count').textContent = String(list.length);
    const box = document.getElementById('hotspot-list');
    box.innerHTML = list.map((hs, idx) => {
      const meta = Array.isArray(hs.points) ? `Poly (${hs.points.length} pts)` : `${hs.x}, ${hs.y}${hs.rot ? ` (${hs.rot}°)` : ''}`;
      return `
        <div class="hs-item ${idx === this.selectedIdx ? 'active' : ''}" data-idx="${idx}">
          <span>#${idx + 1} ${hs.word || hs.id}</span>
          <span style="color:var(--muted);font-size:11px;">${meta}</span>
        </div>
      `;
    }).join('');
    box.querySelectorAll('[data-idx]').forEach((el) => {
      el.addEventListener('click', () => {
        this.selectedIdx = Number(el.dataset.idx);
        this.renderSidebar();
        this.draw();
      });
    });
  }

  renderSidebar() {
    this.renderListOnly();
    const hs = this.getSelectedHotspot();
    const form = document.getElementById('hs-form');
    if (!hs) {
      form.style.display = 'none';
      return;
    }
    form.style.display = 'flex';
    document.getElementById('hs-form-title').textContent = `Hotspot #${this.selectedIdx + 1}`;
    document.getElementById('f-id').value = hs.id || '';
    document.getElementById('f-word').value = hs.word || '';
    document.getElementById('f-id-meaning').value = hs.indonesian || '';
    document.getElementById('f-sentence').value = hs.sentence || '';
    document.getElementById('f-gtopic').value = hs.grammarTopic || '';
    document.getElementById('f-ctx').value = hs.contextPrompt || '';
    document.getElementById('f-gq').value = hs.grammarQuestion || '';
    const opts = hs.grammarOptions || ['', '', ''];
    document.getElementById('f-opt0').value = opts[0] || '';
    document.getElementById('f-opt1').value = opts[1] || '';
    document.getElementById('f-opt2').value = opts[2] || '';
    document.getElementById('f-gans').value = String(hs.grammarAnswerIndex ?? 0);
    document.getElementById('f-gexp').value = hs.grammarExplanation || '';
    this.syncNumericFields(hs);
  }

  draw() {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);
    const theme = this.themes[this.themeIdx];
    if (!theme) return;

    if (!this.sceneAsset || !this.sceneAsset.loaded) {
      drawSceneBlueprint(ctx, w, h, theme, true);
    }

    theme.hotspots.forEach((hs, idx) => {
      const sel = idx === this.selectedIdx;
      const isPoly = Array.isArray(hs.points) && hs.points.length >= 3;

      if (isPoly) {
        ctx.save();
        traceHotspotPath(ctx, hs, w, h);
        ctx.strokeStyle = sel ? '#FACC15' : '#3B82F6';
        ctx.lineWidth = sel ? 3.5 : 2;
        ctx.fillStyle = sel ? 'rgba(250, 204, 21, 0.22)' : 'rgba(59, 130, 246, 0.14)';
        ctx.fill();
        ctx.stroke();

        const p0 = hs.points[0];
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(p0.x * w, p0.y * h - 18, 120, 18);
        ctx.fillStyle = sel ? '#FACC15' : '#FFFFFF';
        ctx.font = '700 11px "Plus Jakarta Sans", sans-serif';
        ctx.fillText(`#${idx + 1} ${hs.word}`, p0.x * w + 4, p0.y * h - 5);

        if (sel) {
          // Edge midpoint curve handles (drag to curve!)
          hs.points.forEach((_, i) => {
            const mid = this.getEdgeMidpoint(hs.points, i);
            ctx.fillStyle = hs.points[i].cp ? '#3B82F6' : '#FFFFFF';
            ctx.strokeStyle = '#1E293B';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(mid.x * w, mid.y * h, 5, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          });

          // Corner vertex handles
          hs.points.forEach((p) => {
            ctx.fillStyle = '#FACC15';
            ctx.strokeStyle = '#1E293B';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(p.x * w, p.y * h, 6, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          });
        }
        ctx.restore();
        return;
      }

      const cx = (hs.x + hs.w / 2) * w;
      const cy = (hs.y + hs.h / 2) * h;
      const bw = hs.w * w;
      const bh = hs.h * h;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(((hs.rot || 0) * Math.PI) / 180);

      ctx.strokeStyle = sel ? '#FACC15' : '#3B82F6';
      ctx.lineWidth = sel ? 3.5 : 2;
      ctx.fillStyle = sel ? 'rgba(250, 204, 21, 0.22)' : 'rgba(59, 130, 246, 0.14)';
      ctx.fillRect(-bw / 2, -bh / 2, bw, bh);
      ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);

      ctx.fillStyle = '#1E293B';
      ctx.fillRect(-bw / 2, -bh / 2, Math.min(bw, 120), 18);
      ctx.fillStyle = sel ? '#FACC15' : '#FFFFFF';
      ctx.font = '700 11px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(`#${idx + 1} ${hs.word}`, -bw / 2 + 4, -bh / 2 + 13);

      if (sel) {
        ctx.strokeStyle = '#1E293B';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, -bh / 2);
        ctx.lineTo(0, -bh / 2 - 22);
        ctx.stroke();

        this.getLocalHandlesPx(hs).forEach((hd) => {
          if (hd.id === 'rot') {
            ctx.fillStyle = '#3B82F6';
            ctx.strokeStyle = '#1E293B';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(hd.x, hd.y, 7, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          } else {
            ctx.fillStyle = '#FACC15';
            ctx.strokeStyle = '#1E293B';
            ctx.lineWidth = 2;
            ctx.fillRect(hd.x - 5, hd.y - 5, 10, 10);
            ctx.strokeRect(hd.x - 5, hd.y - 5, 10, 10);
          }
        });
      }

      ctx.restore();
    });

    if (this.polyDraft.length > 0) {
      ctx.save();
      ctx.strokeStyle = '#22C55E';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      this.polyDraft.forEach((p, i) => {
        if (i === 0) ctx.moveTo(p.x * w, p.y * h);
        else ctx.lineTo(p.x * w, p.y * h);
      });
      if (this.dragCurr) ctx.lineTo(this.dragCurr.x * w, this.dragCurr.y * h);
      ctx.stroke();

      this.polyDraft.forEach((p, i) => {
        ctx.fillStyle = i === 0 ? '#22C55E' : '#FACC15';
        ctx.strokeStyle = '#1E293B';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x * w, p.y * h, i === 0 ? 7 : 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      });
      ctx.restore();
    }

    if (this.mode === 'create' && this.dragStart && this.dragCurr) {
      const x = Math.min(this.dragStart.x, this.dragCurr.x) * w;
      const y = Math.min(this.dragStart.y, this.dragCurr.y) * h;
      const bw = Math.abs(this.dragCurr.x - this.dragStart.x) * w;
      const bh = Math.abs(this.dragCurr.y - this.dragStart.y) * h;
      ctx.strokeStyle = '#22C55E';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(x, y, bw, bh);
      ctx.setLineDash([]);
    }
  }
}

window.addEventListener('DOMContentLoaded', () => new HotspotEditor());
