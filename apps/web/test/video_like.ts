// Test helper: a picture made to look like a shared window (see asVideo).
/** The picture as a shared window can arrive: limited-range colour, and colour (not brightness) blurred over 2×2 pixels like video. */
export function asVideo(frame: {
  data: Uint8Array;
  width: number;
  height: number;
}) {
  const {width: width, height: height} = frame,
    pixels = new Uint8Array(frame.data);
  for (let y = 0; y + 1 < height; y += 2)
    for (let x = 0; x + 1 < width; x += 2) {
      const px = [
        [x, y],
        [x + 1, y],
        [x, y + 1],
        [x + 1, y + 1],
      ].map(([a, b]) => (b * width + a) * 4);
      const luma = px.map(
        i => 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2],
      );
      const blueChroma =
          px.reduce((s, i, k) => s + (pixels[i + 2] - luma[k]), 0) / 4,
        redChroma = px.reduce((s, i, k) => s + (pixels[i] - luma[k]), 0) / 4;
      px.forEach((i, k) => {
        const r = luma[k] + redChroma,
          b = luma[k] + blueChroma,
          g = (luma[k] - 0.299 * r - 0.114 * b) / 0.587;
        [r, g, b].forEach((v, c) => {
          pixels[i + c] = Math.round(
            16 + (Math.max(0, Math.min(255, v)) * 219) / 255,
          );
        });
      });
    }
  return {data: pixels, width: width, height: height};
}
