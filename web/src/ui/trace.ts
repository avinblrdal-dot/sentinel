// Canvas drawing for the breathing trace and the motion strip. Colors come
// from CSS custom properties so both themes stay in one place.

function prep(canvas: HTMLCanvasElement) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth;
  const hgt = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hgt * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(hgt * dpr);
  }
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, hgt);
  const css = getComputedStyle(canvas);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return { ctx, w, h: hgt, v };
}

/**
 * Draw the breathing window. `trace` is mm when calibrated. The vertical
 * scale is fixed at +/-6 mm when calibrated so a breath hold visibly flattens
 * instead of being auto-scaled back up into noise.
 */
export function drawTrace(canvas: HTMLCanvasElement, trace: Float64Array | null, frameRate: number, calibrated: boolean, paused: boolean) {
  const { ctx, w, h, v } = prep(canvas);
  ctx.strokeStyle = v("--line");
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, h / 2 + 0.5);
  ctx.lineTo(w, h / 2 + 0.5);
  ctx.stroke();
  if (!trace || trace.length < 2) return;

  let span = 6;
  if (!calibrated) {
    span = 0;
    for (const x of trace) span = Math.max(span, Math.abs(x));
    span = span * 1.2 || 1;
  }
  const seconds = trace.length / frameRate;
  ctx.fillStyle = v("--faint");
  ctx.font = `11px ${v("--mono") || "monospace"}`;
  for (let s = 5; s < seconds; s += 5) {
    const x = w - (s / seconds) * w;
    ctx.fillRect(x, h - 6, 1, 6);
    ctx.fillText(`-${s}s`, x + 3, h - 2);
  }
  if (calibrated) ctx.fillText("±6 mm", 2, 11);

  ctx.strokeStyle = paused ? v("--alert") : v("--signal");
  ctx.lineWidth = 1.6;
  ctx.lineJoin = "round";
  ctx.beginPath();
  for (let i = 0; i < trace.length; i++) {
    const x = (i / (trace.length - 1)) * w;
    const y = h / 2 - (trace[i] / span) * (h / 2 - 8);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

/** Motion energy over the last few seconds as thin bars. */
export function drawStrip(canvas: HTMLCanvasElement, energyDb: number[], onDb: number) {
  const { ctx, w, h, v } = prep(canvas);
  const n = energyDb.length;
  if (!n) return;
  const bw = w / n;
  for (let i = 0; i < n; i++) {
    const e = Math.max(0, Math.min(1, (energyDb[i] + 10) / 40));
    const bh = Math.max(1, e * h);
    ctx.fillStyle = energyDb[i] > onDb ? v("--ink") : v("--faint");
    ctx.fillRect(i * bw, h - bh, Math.max(1, bw - 1), bh);
  }
}
