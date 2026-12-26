// Test helper: a picture made to look like a shared window (see asVideo).
/** The picture as a shared window can arrive: limited-range colour, and colour (not brightness) blurred over 2×2 pixels like video. */
export function asVideo(p: {data: Uint8Array; width: number; height: number}) {
  const {width: W, height: H} = p,
    d = new Uint8Array(p.data);
  for (let y = 0; y + 1 < H; y += 2)
    for (let x = 0; x + 1 < W; x += 2) {
      const px = [
        [x, y],
        [x + 1, y],
        [x, y + 1],
        [x + 1, y + 1],
      ].map(([a, b]) => (b * W + a) * 4);
      const yv = px.map(
        i => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2],
      );
      const cb = px.reduce((s, i, k) => s + (d[i + 2] - yv[k]), 0) / 4,
        cr = px.reduce((s, i, k) => s + (d[i] - yv[k]), 0) / 4;
      px.forEach((i, k) => {
        const r = yv[k] + cr,
          b = yv[k] + cb,
          g = (yv[k] - 0.299 * r - 0.114 * b) / 0.587;
        [r, g, b].forEach((v, c) => {
          d[i + c] = Math.round(
            16 + (Math.max(0, Math.min(255, v)) * 219) / 255,
          );
        });
      });
    }
  return {data: d, width: W, height: H};
}
