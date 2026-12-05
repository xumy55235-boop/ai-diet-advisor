/* 图片卡通化：平滑色块 → 色阶压缩 → 暖调 → Sobel 墨线
   参数经过实拍餐食图调校，避免木纹等细碎纹理被过度描边。 */
function boxBlur(src, w, h, r) {
  const s = src.data || src;
  const tmp = new Uint8ClampedArray(s.length);
  const out = new Uint8ClampedArray(s.length);
  const win = r * 2 + 1;
  for (let y = 0; y < h; y++) {
    let rs = 0, gs = 0, bs = 0, as = 0;
    for (let x = -r; x <= r; x++) {
      const xx = Math.min(w - 1, Math.max(0, x));
      const i = (y * w + xx) * 4;
      rs += s[i]; gs += s[i + 1]; bs += s[i + 2]; as += s[i + 3];
    }
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      tmp[i] = rs / win; tmp[i + 1] = gs / win; tmp[i + 2] = bs / win; tmp[i + 3] = as / win;
      const xa = Math.min(w - 1, x + r + 1), xr = Math.max(0, x - r);
      const ia = (y * w + xa) * 4, ir = (y * w + xr) * 4;
      rs += s[ia] - s[ir]; gs += s[ia + 1] - s[ir + 1];
      bs += s[ia + 2] - s[ir + 2]; as += s[ia + 3] - s[ir + 3];
    }
  }
  for (let x = 0; x < w; x++) {
    let rs = 0, gs = 0, bs = 0, as = 0;
    for (let y = -r; y <= r; y++) {
      const yy = Math.min(h - 1, Math.max(0, y));
      const i = (yy * w + x) * 4;
      rs += tmp[i]; gs += tmp[i + 1]; bs += tmp[i + 2]; as += tmp[i + 3];
    }
    for (let y = 0; y < h; y++) {
      const i = (y * w + x) * 4;
      out[i] = rs / win; out[i + 1] = gs / win; out[i + 2] = bs / win; out[i + 3] = as / win;
      const ya = Math.min(h - 1, y + r + 1), yr = Math.max(0, y - r);
      const ia = (ya * w + x) * 4, ir = (yr * w + x) * 4;
      rs += tmp[ia] - tmp[ir]; gs += tmp[ia + 1] - tmp[ir + 1];
      bs += tmp[ia + 2] - tmp[ir + 2]; as += tmp[ia + 3] - tmp[ir + 3];
    }
  }
  return { data: out, width: w, height: h };
}

function cartoonize(img, maxSide = 460) {
  const sw = img.naturalWidth || img.width, sh = img.naturalHeight || img.height;
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale)), h = Math.max(1, Math.round(sh * scale));
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0, w, h);
  const base = ctx.getImageData(0, 0, w, h);
  let smooth = boxBlur(base, w, h, 2);
  smooth = boxBlur(smooth, w, h, 2);
  smooth = boxBlur(smooth, w, h, 2);

  const out = ctx.createImageData(w, h);
  const step = 255 / 8; // 9 级色阶，保留层次又足够“画”
  for (let i = 0; i < smooth.data.length; i += 4) {
    let r = smooth.data[i], g = smooth.data[i + 1], b = smooth.data[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    r = lum + (r - lum) * 1.10;
    g = lum + (g - lum) * 1.10;
    b = lum + (b - lum) * 1.10;
    r = Math.min(255, Math.max(0, Math.round(r / step) * step));
    g = Math.min(255, Math.max(0, Math.round(g / step) * step));
    b = Math.min(255, Math.max(0, Math.round(b / step) * step));
    out.data[i] = Math.min(255, r * 0.97 + 9);
    out.data[i + 1] = Math.min(255, g * 0.975 + 6);
    out.data[i + 2] = Math.min(255, b * 0.965 + 4);
    out.data[i + 3] = 255;
  }

  const gray = new Float32Array(w * h);
  for (let p = 0, i = 0; p < gray.length; p++, i += 4) {
    gray[p] = 0.299 * smooth.data[i] + 0.587 * smooth.data[i + 1] + 0.114 * smooth.data[i + 2];
  }
  const at = (x, y) => gray[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  const ink = [78, 66, 50];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = -at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1)
               + at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1);
      const gy = -at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1)
               + at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1);
      const mag = Math.sqrt(gx * gx + gy * gy);
      if (mag > 62) {
        const t = Math.min(0.70, (mag - 62) / 100);
        const i = (y * w + x) * 4;
        out.data[i] = out.data[i] * (1 - t) + ink[0] * t;
        out.data[i + 1] = out.data[i + 1] * (1 - t) + ink[1] * t;
        out.data[i + 2] = out.data[i + 2] * (1 - t) + ink[2] * t;
      }
    }
  }
  ctx.putImageData(out, 0, 0);
  return c;
}
