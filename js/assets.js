/**
 * Shared 16:9 zero-drift coordinate mapping, graceful image loader (.webp -> .png -> Canvas fallback),
 * and Boss Owl fallback drawing.
 */

export function getClientNormCoords(clientX, clientY, targetEl) {
  const rect = targetEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return { x: 0.5, y: 0.5 };
  const x = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  const y = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
  return { x, y };
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const lenSq = vx * vx + vy * vy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * vx + (py - y1) * vy) / lenSq));
  return Math.hypot(px - (x1 + t * vx), py - (y1 + t * vy));
}

function flattenPolygonPoints(pts, steps = 8) {
  const flat = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    if (a.cp) {
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        const mt = 1 - t;
        flat.push({
          x: mt * mt * a.x + 2 * mt * t * a.cp.x + t * t * b.x,
          y: mt * mt * a.y + 2 * mt * t * a.cp.y + t * t * b.y
        });
      }
    } else {
      flat.push({ x: a.x, y: a.y });
    }
  }
  return flat;
}

export function traceHotspotPath(ctx, hs, w, h) {
  if (Array.isArray(hs.points) && hs.points.length >= 3) {
    const pts = hs.points;
    ctx.beginPath();
    ctx.moveTo(pts[0].x * w, pts[0].y * h);
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      if (a.cp) {
        ctx.quadraticCurveTo(a.cp.x * w, a.cp.y * h, b.x * w, b.y * h);
      } else {
        ctx.lineTo(b.x * w, b.y * h);
      }
    }
    ctx.closePath();
    return true;
  }
  return false;
}

export function isPointInHotspot(px, py, hs, padding = 0) {
  if (Array.isArray(hs.points) && hs.points.length >= 3) {
    const pts = flattenPolygonPoints(hs.points, 8);
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i].x, yi = pts[i].y;
      const xj = pts[j].x, yj = pts[j].y;
      const intersect = ((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-9) + xi);
      if (intersect) inside = !inside;
    }
    if (inside) return true;
    if (padding > 0) {
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        if (distToSegment(px, py, pts[j].x, pts[j].y, pts[i].x, pts[i].y) <= padding) {
          return true;
        }
      }
    }
    return false;
  }

  const cx = hs.x + hs.w / 2;
  const cy = hs.y + hs.h / 2;
  const dx = px - cx;
  const dy = py - cy;
  const rad = -((hs.rot || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;
  return Math.abs(lx) <= hs.w / 2 + padding && Math.abs(ly) <= hs.h / 2 + padding;
}

export function sizeCanvasToStage(canvas, stageEl) {
  if (!canvas || !stageEl) return;
  const w = Math.max(320, Math.round(stageEl.clientWidth));
  const h = Math.max(180, Math.round(stageEl.clientHeight));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}

export function loadImageWithFallback(basePathWithoutExt) {
  return new Promise((resolve) => {
    const cleanBase = basePathWithoutExt.replace(/\.(webp|png|jpg|jpeg)$/i, '');
    const imgWebp = new Image();
    imgWebp.onload = () => resolve({ img: imgWebp, loaded: true, src: `${cleanBase}.webp` });
    imgWebp.onerror = () => {
      const imgPng = new Image();
      imgPng.onload = () => resolve({ img: imgPng, loaded: true, src: `${cleanBase}.png` });
      imgPng.onerror = () => resolve({ img: null, loaded: false, src: null });
      imgPng.src = `${cleanBase}.png`;
    };
    imgWebp.src = `${cleanBase}.webp`;
  });
}

export function drawSceneBlueprint(ctx, width, height, theme, showBoxes = false) {
  ctx.save();
  ctx.fillStyle = '#E2E8F0';
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = 'rgba(30, 41, 59, 0.08)';
  ctx.lineWidth = 1;
  for (let c = 0; c <= 16; c++) {
    const gx = (width * c) / 16;
    ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, height); ctx.stroke();
  }
  for (let r = 0; r <= 9; r++) {
    const gy = (height * r) / 9;
    ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(width, gy); ctx.stroke();
  }

  (theme.hotspots || []).forEach((hs, idx) => {
    const bx = hs.x * width;
    const by = hs.y * height;
    const bw = hs.w * width;
    const bh = hs.h * height;
    ctx.fillStyle = 'rgba(59, 130, 246, 0.16)';
    ctx.strokeStyle = showBoxes ? '#FACC15' : '#1E293B';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 8);
    ctx.fill();
    ctx.stroke();

    if (showBoxes) {
      ctx.fillStyle = '#1E293B';
      ctx.font = '700 12px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(`#${idx + 1}`, bx + 6, by + 16);
    }
  });
  ctx.restore();
}

export function drawBossFallback(ctx, x, y, size, state = 'idle', time = 0) {
  ctx.save();
  const bob = state === 'defeated' ? 8 : Math.sin(time * 0.005) * 4;
  ctx.translate(x, y + bob);

  const r = size * 0.42;
  ctx.fillStyle = state === 'hit' ? '#EF4444' : (state === 'defeated' ? '#64748B' : '#3B82F6');
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(-r, -r, r * 2, r * 1.9, 16);
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-r * 0.75, -r); ctx.lineTo(-r * 0.45, -r * 1.32); ctx.lineTo(-r * 0.15, -r);
  ctx.moveTo(r * 0.75, -r); ctx.lineTo(r * 0.45, -r * 1.32); ctx.lineTo(r * 0.15, -r);
  ctx.fillStyle = '#FACC15';
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = state === 'hit' ? '#FEF08A' : '#FFFFFF';
  ctx.beginPath();
  ctx.arc(-r * 0.36, -r * 0.12, r * 0.22, 0, Math.PI * 2);
  ctx.arc(r * 0.36, -r * 0.12, r * 0.22, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#FACC15';
  ctx.beginPath();
  ctx.moveTo(-7, 2); ctx.lineTo(7, 2); ctx.lineTo(0, 12);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}
