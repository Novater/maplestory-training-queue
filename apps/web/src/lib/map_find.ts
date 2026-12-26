// Finds the game's minimap in a picture of the game window and cuts out its title, ready to read.
// The minimap can be anywhere, open or folded (the − button), with or without its name panel; what
// it always has is the orange WORLD button at the right of its title bar, so that's what we look for.
//
//   open:   [mini map          - + WORLD]      folded: [Street : Map name  - + WORLD]
//           [icon  Street                ]
//           [icon  Map name              ]
//
// The cut-out is black text on white, scaled up so each line is about 60 px tall (what the text
// reader likes best).

export interface Px {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}
export interface MapCut {
  /** 'panel': the open minimap's name panel; 'title': the title bar (folded: the map's name; open with the panel hidden: "mini map"). */
  kind: 'panel' | 'title';
  /** The cut-out: black text on white, 1 byte a pixel. */
  bin: Uint8Array;
  w: number;
  h: number;
  /** Where the WORLD button was, to look there first next time. */
  at: {x: number; y: number; w: number; h: number};
  /** A short fingerprint of the cut-out: reading again is only needed when it changes. */
  hash: string;
}

const near = (
  d: Px['data'],
  i: number,
  r: number,
  g: number,
  b: number,
  tolerance: number,
) =>
  Math.abs(d[i] - r) <= tolerance &&
  Math.abs(d[i + 1] - g) <= tolerance &&
  Math.abs(d[i + 2] - b) <= tolerance;
// Shared windows come through a video encoder: colours drift a little and small things blur, so these are loose.
const isOrange = (d: Px['data'], i: number) =>
  d[i] >= 175 &&
  d[i + 1] >= 110 &&
  d[i + 1] <= 200 &&
  d[i] - d[i + 1] >= 25 &&
  d[i + 1] - d[i + 2] >= 45 &&
  d[i] - d[i + 2] >= 110;
const isPanel = (d: Px['data'], i: number) => near(d, i, 153, 187, 204, 24);
const isLight = (d: Px['data'], i: number) =>
  d[i] >= 195 && d[i + 1] >= 195 && d[i + 2] >= 195;

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Orange blobs shaped like the WORLD button (about 4 times wider than tall), biggest first. */
function worldButtons(frame: Px, area?: Box): Box[] {
  const {data: pixels, width: width, height: height} = frame;
  const step = 2; // look at every other pixel: the button is at least 8 px tall
  const region = area ?? {x0: 0, y0: 0, x1: width - 1, y1: height - 1};
  const gridWidth = Math.floor((region.x1 - region.x0) / step) + 1,
    gridHeight = Math.floor((region.y1 - region.y0) / step) + 1;
  const mask = new Uint8Array(gridWidth * gridHeight);
  for (let gridY = 0; gridY < gridHeight; gridY++)
    for (let gridX = 0; gridX < gridWidth; gridX++) {
      const x = region.x0 + gridX * step,
        y = region.y0 + gridY * step;
      if (isOrange(pixels, (y * width + x) * 4))
        mask[gridY * gridWidth + gridX] = 1;
    }
  const out: Box[] = [];
  const stack: number[] = [];
  for (let cell = 0; cell < mask.length; cell++) {
    if (mask[cell] !== 1) continue;
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -1,
      y1 = -1,
      size = 0;
    mask[cell] = 2;
    stack.push(cell);
    while (stack.length) {
      const current = stack.pop()!;
      const gridX = current % gridWidth,
        gridY = (current - gridX) / gridWidth;
      size++;
      if (gridX < x0) x0 = gridX;
      if (gridX > x1) x1 = gridX;
      if (gridY < y0) y0 = gridY;
      if (gridY > y1) y1 = gridY;
      for (const neighbour of [
        current - 1,
        current + 1,
        current - gridWidth,
        current + gridWidth,
      ]) {
        if (neighbour < 0 || neighbour >= mask.length || mask[neighbour] !== 1)
          continue;
        if (
          (neighbour === current - 1 && gridX === 0) ||
          (neighbour === current + 1 && gridX === gridWidth - 1)
        )
          continue;
        mask[neighbour] = 2;
        stack.push(neighbour);
      }
    }
    const boxWidth = (x1 - x0 + 1) * step,
      boxHeight = (y1 - y0 + 1) * step;
    const fill = size / ((x1 - x0 + 1) * (y1 - y0 + 1));
    if (
      boxHeight >= 6 &&
      boxHeight <= 60 &&
      boxWidth / boxHeight >= 2.6 &&
      boxWidth / boxHeight <= 7 &&
      fill > 0.4
    )
      out.push({
        x0: region.x0 + x0 * step,
        y0: region.y0 + y0 * step,
        x1: region.x0 + x1 * step + step - 1,
        y1: region.y0 + y1 * step + step - 1,
      });
  }
  return out.sort(
    (first, second) =>
      (second.x1 - second.x0) * (second.y1 - second.y0) -
      (first.x1 - first.x0) * (first.y1 - first.y0),
  );
}

/** The minimap's − and + buttons sit just left of WORLD: something bright blue there. */
function hasBlueButtons(frame: Px, box: Box): number | null {
  const {data: pixels, width: width} = frame;
  const height = box.y1 - box.y0 + 1,
    y = (box.y0 + box.y1) >> 1;
  for (let x = box.x0 - 1; x >= Math.max(0, box.x0 - 4 * height); x--) {
    const i = (y * width + x) * 4;
    if (pixels[i + 2] >= 190 && pixels[i] <= 130 && pixels[i + 1] >= 140) {
      // Walk left over the buttons to where the title bar's own background starts.
      let left = x;
      for (let k = x; k >= Math.max(0, box.x0 - 5 * height); k--) {
        const j = (y * width + k) * 4;
        if (pixels[j + 2] >= 160 && pixels[j] <= 140) left = k;
        else if (left - k > height) break;
      }
      return left;
    }
  }
  return null;
}

/** Scale a black-on-white mask up by k (nearest pixel: the game's font is pixel art). */
function scaleUp(
  source: Uint8Array,
  width: number,
  height: number,
  factor: number,
) {
  if (factor === 1) return {bin: source, w: width, h: height};
  const W = width * factor,
    H = height * factor,
    out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const sourceRow = ((y / factor) | 0) * width;
    for (let x = 0; x < W; x++)
      out[y * W + x] = source[sourceRow + ((x / factor) | 0)];
  }
  return {bin: out, w: W, h: H};
}

function fingerprint(bits: Uint8Array, width: number, height: number): string {
  // Count dark pixels in an 8×4 grid: changes when the text changes, not with a pixel of noise.
  const cells = new Array(32).fill(0);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (!bits[y * width + x])
        cells[(((y * 4) / height) | 0) * 8 + (((x * 8) / width) | 0)]++;
  const cellSize = (width * height) / 32;
  return cells
    .map(c => Math.min(35, Math.round((c / cellSize) * 70)).toString(36))
    .join('');
}

/** Cut out rows y0..y1, columns x0..x1: text pixels (white, or dark) → black, the rest → white, with a margin. */
function cut(
  frame: Px,
  box: Box,
  dark: boolean,
  lineHeight: number,
): {bin: Uint8Array; w: number; h: number} {
  const {data: pixels, width: width} = frame;
  const margin = 6;
  const sourceWidth = box.x1 - box.x0 + 1 + 2 * margin,
    height = box.y1 - box.y0 + 1 + 2 * margin;
  const bits = new Uint8Array(sourceWidth * height).fill(255);
  for (let y = box.y0; y <= box.y1; y++)
    for (let x = box.x0; x <= box.x1; x++) {
      const i = (y * width + x) * 4;
      const isInk = dark
        ? Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) < 90
        : Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) > 200;
      if (isInk)
        bits[(y - box.y0 + margin) * sourceWidth + (x - box.x0 + margin)] = 0;
    }
  const k = Math.max(1, Math.min(6, Math.round(60 / Math.max(1, lineHeight))));
  return scaleUp(bits, sourceWidth, height, k);
}

/**
 * Some browsers hand over the shared window in "limited range" colour (black is 16, white 235),
 * which dulls the game's colours. When nothing is near full black or full white, stretch it back
 * (as the EXP reader does). Returns how it was stretched, for problem reports.
 */
export function fullRange(frame: Px): {
  p: Px;
  lo: number;
  hi: number;
  stretched: boolean;
} {
  const pixels = frame.data;
  let darkest = 255,
    brightest = 0;
  for (let i = 0; i < pixels.length; i += 4 * 13) {
    const a = Math.min(pixels[i], pixels[i + 1], pixels[i + 2]),
      b = Math.max(pixels[i], pixels[i + 1], pixels[i + 2]);
    if (a < darkest) darkest = a;
    if (b > brightest) brightest = b;
  }
  if (darkest < 12 || brightest > 240)
    return {p: frame, lo: darkest, hi: brightest, stretched: false};
  const out = new Uint8ClampedArray(pixels.length);
  for (let i = 0; i < pixels.length; i += 4) {
    out[i] = ((pixels[i] - 16) * 255) / 219;
    out[i + 1] = ((pixels[i + 1] - 16) * 255) / 219;
    out[i + 2] = ((pixels[i + 2] - 16) * 255) / 219;
    out[i + 3] = 255;
  }
  return {
    p: {width: frame.width, height: frame.height, data: out},
    lo: darkest,
    hi: brightest,
    stretched: true,
  };
}

/** What the finder saw, for a problem report: the picture's colour range and every orange blob it considered. */
export function findMinimapDebug(original: Px) {
  const stretched = fullRange(original);
  const frame = stretched.p,
    pixels = frame.data,
    width = frame.width;
  const mean = (box: Box) => {
    const sums = [0, 0, 0];
    let count = 0;
    for (let y = box.y0; y <= box.y1; y += 2)
      for (let x = box.x0; x <= box.x1; x += 2) {
        const i = (y * width + x) * 4;
        sums[0] += pixels[i];
        sums[1] += pixels[i + 1];
        sums[2] += pixels[i + 2];
        count++;
      }
    return sums.map(v => Math.round(v / Math.max(1, count)));
  };
  // Anything orange-ish (looser than the finder), so a near miss shows up.
  const loose: Box[] = [];
  const seen = new Uint8Array(
    Math.ceil(width / 4) * Math.ceil(frame.height / 4),
  );
  for (let y = 0; y < frame.height; y += 4)
    for (let x = 0; x < width; x += 4) {
      const i = (y * width + x) * 4;
      if (!(
        pixels[i] > 150 &&
        pixels[i] - pixels[i + 2] > 90 &&
        pixels[i + 1] > 90 &&
        pixels[i + 1] < 200
      ))
        continue;
      const cell = (y >> 2) * Math.ceil(width / 4) + (x >> 2);
      if (seen[cell]) continue;
      seen[cell] = 1;
      let x1 = x,
        y1 = y;
      while (
        x1 + 1 < width &&
        pixels[(y * width + x1 + 1) * 4] > 150 &&
        pixels[(y * width + x1 + 1) * 4] -
          pixels[(y * width + x1 + 1) * 4 + 2] >
          90
      )
        x1++;
      while (
        y1 + 1 < frame.height &&
        pixels[((y1 + 1) * width + x) * 4] > 150 &&
        pixels[((y1 + 1) * width + x) * 4] -
          pixels[((y1 + 1) * width + x) * 4 + 2] >
          90
      )
        y1++;
      for (let sampleY = y; sampleY <= y1; sampleY += 4)
        for (let sampleX = x; sampleX <= x1; sampleX += 4)
          seen[(sampleY >> 2) * Math.ceil(width / 4) + (sampleX >> 2)] = 1;
      if (x1 - x >= 12 && y1 - y >= 3) loose.push({x0: x, y0: y, x1, y1});
    }
  const strict = worldButtons(frame);
  return {
    frame: `${frame.width}x${frame.height}`,
    range: [stretched.lo, stretched.hi],
    stretched: stretched.stretched,
    buttons: strict.slice(0, 6).map(b => ({
      box: [b.x0, b.y0, b.x1 - b.x0 + 1, b.y1 - b.y0 + 1],
      rgb: mean(b),
      blue: hasBlueButtons(frame, b) !== null,
    })),
    orangeish: loose.slice(0, 12).map(b => ({
      box: [b.x0, b.y0, b.x1 - b.x0 + 1, b.y1 - b.y0 + 1],
      rgb: mean(b),
    })),
    found: findMinimap(original)?.kind ?? null,
  };
}

/**
 * The minimap's title, cut out and ready to read, or null when there's no minimap in the picture
 * (closed, or covered by another window). `hint` is where the WORLD button was last time.
 */
export function findMinimap(
  original: Px,
  hint?: MapCut['at'] | null,
): MapCut | null {
  const frame = fullRange(original).p;
  const {data: pixels, width: width, height: height} = frame;
  let buttons: Box[] = [];
  if (hint) {
    const pad = hint.h * 3;
    const area = {
      x0: Math.max(0, hint.x - pad * 8),
      y0: Math.max(0, hint.y - pad),
      x1: Math.min(width - 1, hint.x + hint.w + pad),
      y1: Math.min(height - 1, hint.y + hint.h + pad),
    };
    buttons = worldButtons(frame, area);
  }
  if (!buttons.length) buttons = worldButtons(frame);
  for (const button of buttons) {
    const blueButtonsX = hasBlueButtons(frame, button);
    if (blueButtonsX === null) continue;
    const buttonHeight = button.y1 - button.y0 + 1;
    // The title bar: light background to the left of the buttons, until the window's edge.
    const titleTop = Math.max(0, button.y0 - 1),
      titleBottom = Math.min(height - 1, button.y1 + 1);
    let left = blueButtonsX - 2,
      gap = 0;
    for (let x = blueButtonsX - 2; x >= 0; x--) {
      let light = 0;
      for (let y = titleTop; y <= titleBottom; y++)
        if (isLight(pixels, (y * width + x) * 4)) light++;
      if (light >= 2) {
        left = x;
        gap = 0;
      } else if (++gap > Math.max(3, buttonHeight >> 2)) break;
    }
    if (blueButtonsX - left < buttonHeight * 3) continue; // too short to be a title bar
    const position = {
      x: button.x0,
      y: button.y0,
      w: button.x1 - button.x0 + 1,
      h: buttonHeight,
    };
    // The name panel, if it's open: the panel's blue-grey just under the title bar.
    let pTop = -1,
      pBot = -1;
    const sampleXs = [0.3, 0.5, 0.7, 0.9].map(f =>
      Math.round(left + (blueButtonsX - left) * f),
    );
    for (
      let y = button.y1 + 1;
      y < Math.min(height, button.y1 + buttonHeight * 9);
      y++
    ) {
      if (sampleXs.some(x => isPanel(pixels, (y * width + x) * 4))) {
        if (pTop < 0) pTop = y;
        pBot = y;
      } else if (pTop >= 0 && y - pBot > buttonHeight) break;
    }
    if (pTop >= 0 && pBot - pTop >= buttonHeight * 2) {
      const panelHeight = pBot - pTop + 1;
      // The map's round icon takes a square at the left of the panel; the text starts after it.
      const box = {
        x0: Math.min(button.x1, left + Math.round(panelHeight * 0.95)),
        y0: pTop,
        x1: button.x1 + 2,
        y1: pBot,
      };
      const c = cut(frame, box, false, panelHeight / 2.2);
      return {
        kind: 'panel',
        ...c,
        at: position,
        hash: 'p' + fingerprint(c.bin, c.w, c.h),
      };
    }
    const minimapCut = cut(
      frame,
      {x0: left, y0: titleTop, x1: blueButtonsX - 2, y1: titleBottom},
      true,
      buttonHeight * 0.8,
    );
    return {
      kind: 'title',
      ...minimapCut,
      at: position,
      hash: 't' + fingerprint(minimapCut.bin, minimapCut.w, minimapCut.h),
    };
  }
  return null;
}
