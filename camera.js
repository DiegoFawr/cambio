'use strict';

/* Reads a price with the phone's camera and hands it to the converter.
   No picture leaves the phone: the text reader (Tesseract) is downloaded once, saved, and runs here. */

const between = (value, low, high) => Math.min(high, Math.max(low, value));
const middle = list => list.slice().sort((a, b) => a - b)[list.length - 1 >> 1];
const digitsIn = text => text.replace(/\D/g, '');

/* ---------- Finding rows of figures in the picture ----------
   The reader does badly with whole pictures and well with one clean row of text,
   so the row that looks like the price is picked out first. */

const WIDE = 800; // the framed area is worked on at this width

// The framed area in greys, 0 = darkest and 1 = lightest, with full contrast and the grain smoothed out.
function greysOf(source, area) {
  const w = WIDE, h = Math.round(WIDE * area.h / area.w), n = w * h;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(source, area.x, area.y, area.w, area.h, 0, 0, w, h);
  const pixels = pen.getImageData(0, 0, w, h).data;
  const raw = new Float32Array(n), grey = new Float32Array(n), counts = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    raw[i] = .299 * pixels[i * 4] + .587 * pixels[i * 4 + 1] + .114 * pixels[i * 4 + 2];
    counts[raw[i] | 0]++;
  }
  const level = share => {
    let seen = 0, tone = 0;
    while (tone < 255 && (seen += counts[tone]) < share * n) tone++;
    return tone;
  };
  const low = level(.01), range = Math.max(level(.99) - low, 30);
  for (let y = 0; y < h; y++) {
    const up = y ? -w : 0, down = y < h - 1 ? w : 0;
    for (let x = 0; x < w; x++) {
      const p = y * w + x, left = x ? -1 : 0, right = x < w - 1 ? 1 : 0;
      const sum = raw[p + up + left] + raw[p + up] + raw[p + up + right] + raw[p + left] + raw[p] + raw[p + right]
        + raw[p + down + left] + raw[p + down] + raw[p + down + right];
      grey[p] = between((sum / 9 - low) / range, 0, 1);
    }
  }
  return { grey, w, h };
}

// The usual tone around each point: the middle tone of a wide neighbourhood, worked out on a coarse grid.
// Without it, the paper around big letters passes for ink of the opposite colour.
function groundOf({ grey, w, h }) {
  const tile = 16, tones = 32, cols = Math.ceil(w / tile), rows = Math.ceil(h / tile), reach = Math.round(h * .35 / tile);
  const counts = new Float64Array((cols + 1) * (rows + 1) * tones), at = (x, y) => (y * (cols + 1) + x) * tones;
  for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) {
    counts[at((x / tile | 0) + 1, (y / tile | 0) + 1) + Math.min(tones - 1, grey[p] * tones | 0)]++;
  }
  // Running totals, so counting any rectangle takes four reads
  for (let y = 1; y <= rows; y++) for (let x = 1; x <= cols; x++) for (let tone = 0; tone < tones; tone++) {
    counts[at(x, y) + tone] += counts[at(x - 1, y) + tone] + counts[at(x, y - 1) + tone] - counts[at(x - 1, y - 1) + tone];
  }
  const grid = new Float32Array(cols * rows);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const x0 = Math.max(0, x - reach), x1 = Math.min(cols, x + reach + 1), y0 = Math.max(0, y - reach), y1 = Math.min(rows, y + reach + 1);
    const count = tone => counts[at(x1, y1) + tone] - counts[at(x0, y1) + tone] - counts[at(x1, y0) + tone] + counts[at(x0, y0) + tone];
    let total = 0, seen = 0, tone = 0;
    for (let i = 0; i < tones; i++) total += count(i);
    while (tone < tones - 1 && (seen += count(tone)) < total / 2) tone++;
    grid[y * cols + x] = (tone + .5) / tones;
  }
  const ground = new Float32Array(w * h);
  for (let y = 0, p = 0; y < h; y++) {
    const v = between(y / tile - .5, 0, rows - 1), r = Math.min(rows - 2, v | 0), low = v - r;
    for (let x = 0; x < w; x++, p++) {
      const u = between(x / tile - .5, 0, cols - 1), c = Math.min(cols - 2, u | 0), far = u - c, q = r * cols + c;
      ground[p] = (grid[q] * (1 - far) + grid[q + 1] * far) * (1 - low) + (grid[q + cols] * (1 - far) + grid[q + cols + 1] * far) * low;
    }
  }
  return ground;
}

// Marks what stands out from its surroundings: dark marks on light, and light marks on dark.
function inkIn(picture) {
  const { grey, w, h } = picture, ground = groundOf(picture), row = w + 1, reach = Math.round(h * .2);
  const sums = new Float64Array(row * (h + 1)), squares = new Float64Array(row * (h + 1));
  for (let y = 0; y < h; y++) for (let x = 0, sum = 0, square = 0; x < w; x++) {
    const tone = grey[y * w + x], q = (y + 1) * row + x + 1;
    sum += tone;
    square += tone * tone;
    sums[q] = sums[q - row] + sum;
    squares[q] = squares[q - row] + square;
  }
  const dark = new Uint8Array(w * h), light = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - reach), y1 = Math.min(h, y + reach + 1), a = y0 * row, b = y1 * row;
    for (let x = 0; x < w; x++) {
      const p = y * w + x, x0 = Math.max(0, x - reach), x1 = Math.min(w, x + reach + 1), n = (x1 - x0) * (y1 - y0);
      const mean = (sums[b + x1] - sums[a + x1] - sums[b + x0] + sums[a + x0]) / n;
      const spread = Math.sqrt(Math.max(0, (squares[b + x1] - squares[a + x1] - squares[b + x0] + squares[a + x0]) / n - mean * mean));
      const enough = Math.max(spread * .2, .12);
      if (mean - grey[p] > enough && ground[p] - grey[p] > .12) dark[p] = 1;
      else if (grey[p] - mean > enough && grey[p] - ground[p] > .12) light[p] = 1;
    }
  }
  return [dark, light];
}

// Groups touching marks into shapes. `owner` holds each point's shape id, 0 for none.
function shapesOf(ink, w, h) {
  const owner = new Int32Array(w * h), stack = new Int32Array(w * h), shapes = [];
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start] || owner[start]) continue;
    const shape = { id: shapes.length + 1, x0: w, y0: h, x1: 0, y1: 0, ink: 0 };
    let size = 1;
    stack[0] = start;
    owner[start] = shape.id;
    while (size) {
      const p = stack[--size], x = p % w, y = (p - x) / w;
      shape.ink++;
      if (x < shape.x0) shape.x0 = x;
      if (x >= shape.x1) shape.x1 = x + 1;
      if (y < shape.y0) shape.y0 = y;
      if (y >= shape.y1) shape.y1 = y + 1;
      for (let j = Math.max(0, y - 1); j <= y + 1 && j < h; j++) for (let i = Math.max(0, x - 1); i <= x + 1 && i < w; i++) {
        const q = j * w + i;
        if (ink[q] && !owner[q]) { owner[q] = shape.id; stack[size++] = q; }
      }
    }
    shape.w = shape.x1 - shape.x0;
    shape.h = shape.y1 - shape.y0;
    shape.x = (shape.x0 + shape.x1) / 2;
    shape.y = (shape.y0 + shape.y1) / 2;
    shape.edge = shape.x0 === 0 || shape.y0 === 0 || shape.x1 === w || shape.y1 === h;
    shapes.push(shape);
  }
  return { owner, shapes };
}

// A dot or comma next to figures of height `tall`
const isMark = (shape, tall) => shape.h < tall * .65 && shape.h > tall * .07 && shape.w < tall * .45 && shape.w > tall * .05;

// Rows of shapes that could be figures: about the same height, side by side. Best first.
function rowsOf({ owner, shapes }, w, h) {
  const inside = shapes.filter(shape => !shape.edge), rows = [];
  // A 1 in thin letters is a mere line. So is the edge of a label, but that one doesn't match the figures next to it.
  const thin = shape => shape.w < shape.h * .12, level = (a, b) => Math.abs(a.h - b.h) < b.h * .2 && Math.abs(a.y - b.y) < b.h * .2;
  const figures = inside.filter(({ w: wide, h: tall, ink }) =>
    tall > h * .065 && tall < h * .8 && wide > tall * .04 && wide < tall * 4.5 && ink > wide * tall * .12);
  for (const shape of figures.sort((a, b) => a.x0 - b.x0)) {
    let home = null, nearest = Infinity;
    for (const row of rows) {
      const last = row[row.length - 1], tall = middle(row.map(f => f.h)), gap = shape.x0 - Math.max(...row.map(f => f.x1));
      const shared = Math.min(shape.y1, last.y1) - Math.max(shape.y0, last.y0), foot = Math.max(shape.y1, last.y1);
      if (gap < -tall * .5 || gap > tall * 1.7 || Math.abs(gap) >= nearest) continue;
      const alike = size => shape.h > size * .62 && shape.h < size * 1.6;
      if (!(alike(tall) || alike(last.h)) || shared < Math.min(shape.h, last.h) * .6) continue;
      if ((thin(shape) || thin(last)) && !level(shape, last)) continue;
      // A wide gap is fine in typewriter-like letters, when a dot or comma stands in it.
      if (gap < tall * .8 || inside.some(mark => isMark(mark, tall) && mark.x0 > last.x1 - tall * .15 && mark.x1 < shape.x0 + tall * .15
        && mark.y > foot - tall * .4 && mark.y0 < foot + tall * .1)) { home = row; nearest = Math.abs(gap); }
    }
    if (home) home.push(shape); else rows.push([shape]);
  }
  return rows.filter(row => !row.every(thin)).map(row => {
    const n = row.length, tall = middle(row.map(f => f.h)), x0 = row[0].x0, x1 = Math.max(...row.map(f => f.x1));
    const mx = row.reduce((sum, f) => sum + f.x, 0) / n, my = row.reduce((sum, f) => sum + f.y, 0) / n;
    const tilt = n < 2 ? 0 : between(row.reduce((sum, f) => sum + (f.x - mx) * (f.y - my), 0) / row.reduce((sum, f) => sum + (f.x - mx) ** 2, 1), -.3, .3);
    const line = x => my + (x - mx) * tilt; // height of the middle of the row at x
    const barcode = n > 3 && middle(row.map(f => f.w / f.h)) < .2;
    const off = Math.hypot((x0 + x1) / 2 / w - .5, my / h - .5);
    return { figures: row, owner, shapes, tall, tilt, line, x1, score: barcode ? 0 : tall * (1.2 - off) * (n === 1 ? .3 : n === 2 ? .8 : 1) };
  }).filter(row => row.score > 0);
}

// Looks at a row again, closer: ink and paper tones are now known, so a line halfway between them
// separates touching figures and recovers those lost near a label's border or under glare.
function lookCloser({ grey, w, h }, row) {
  const { figures, owner, tall, line, light, x1 } = row, x0 = figures[0].x0, mine = new Set(figures.map(f => f.id));
  const left = Math.max(0, Math.round(x0 - tall * 2.5)), right = Math.min(w, Math.round(x1 + tall * 2.5)), wide = right - left;
  const top = Math.max(0, Math.round(Math.min(line(left), line(right)) - tall * 1.1)), foot = Math.min(h, Math.round(Math.max(line(left), line(right)) + tall * 1.1)), high = foot - top;
  const tone = p => light ? 1 - grey[p] : grey[p], totals = [0, 1, 2, 3].map(() => new Float64Array(x1 - x0 + 1));
  for (let x = x0; x < x1; x++) {
    const seen = [0, 0, 0, 0]; // ink, how much of it, paper, how much of it
    for (let y = Math.max(0, Math.round(line(x) - tall * .6)); y < line(x) + tall * .6 && y < h; y++) {
      const p = y * w + x, kind = mine.has(owner[p]) ? 0 : owner[p] ? -1 : 2;
      if (kind >= 0) { seen[kind] += tone(p); seen[kind + 1]++; }
    }
    seen.forEach((value, i) => { totals[i][x - x0 + 1] = totals[i][x - x0] + value; });
  }
  const near = { grey: new Float32Array(wide * high), w: wide, h: high }, ink = new Uint8Array(wide * high);
  for (let x = 0; x < wide; x++) {
    const middleX = between(x + left - x0, 0, x1 - x0), a = Math.max(0, Math.round(middleX - tall)), b = Math.min(x1 - x0, Math.round(middleX + tall));
    const mean = i => (totals[i][b] - totals[i][a]) / (totals[i + 1][b] - totals[i + 1][a] || 1), halfway = (mean(0) + mean(2)) / 2;
    for (let y = 0; y < high; y++) {
      const p = (y + top) * w + x + left;
      near.grey[y * wide + x] = grey[p];
      if (tone(p) < halfway) ink[y * wide + x] = 1;
    }
  }
  const found = rowsOf(shapesOf(ink, wide, high), wide, high).filter(r => Math.abs(r.line((x0 + x1) / 2 - left) + top - line((x0 + x1) / 2)) < tall * .4 && r.tall > tall * .6 && r.tall < tall * 1.5);
  const best = found.sort((a, b) => b.x1 - b.figures[0].x0 - a.x1 + a.figures[0].x0)[0]; // the longest
  return best ? { ...best, light, picture: near } : { ...row, picture: { grey, w, h } };
}

// A dot or comma right after the first shape means it is a figure, not a currency sign.
function markAfterFirst({ figures: [first, second], shapes, tall }) {
  return !!second && shapes.some(mark => isMark(mark, tall) && mark.x0 > first.x1 - tall * .1 && mark.x1 < second.x0 + tall * .1 && Math.abs(mark.y1 - second.y1) < tall * .4);
}

// How far left and right a shape's ink reaches in some bands of its height, once levelled. All from 0 to 1.
function reaches({ picture, owner, tilt }, shape, ...bands) {
  const spans = [[0, 1], ...bands].map(([from, to]) => ({ from, to, left: Infinity, right: -Infinity }));
  for (let y = shape.y0; y < shape.y1; y++) for (let x = shape.x0; x < shape.x1; x++) {
    if (owner[y * picture.w + x] !== shape.id) continue;
    const height = (y + .5 - shape.y0) / shape.h, level = x + tilt * (y - shape.y);
    for (const span of spans) if (height >= span.from && height <= span.to) {
      span.left = Math.min(span.left, level);
      span.right = Math.max(span.right, level + 1);
    }
  }
  const [whole, ...rest] = spans, wide = whole.right - whole.left;
  return rest.map(({ left, right }) => ({ left: (left - whole.left) / wide, right: (right - whole.left) / wide }));
}

// Whether the row starts with a currency sign, which would confuse the reader.
function startsWithSign(row) {
  const { figures, tall, line } = row;
  if (figures.length < 2 || markAfterFirst(row)) return false;
  const [sign, ...rest] = figures;
  // ₱ and P: wide at the top, with a stem down the left side and nothing at the lower right. No figure is like that:
  // a 9 may end at the lower left too, but gets there from the right.
  const [top, waist, stem, foot] = reaches(row, sign, [.05, .4], [.3, .45], [.64, .74], [.78, .97]);
  if (top.right > .8 && waist.left < .2 && stem.left < .32 && foot.left < .45 && foot.right < .74) return true;
  // $ reaches above and below the figures next to it, by about the same.
  const head = f => f.y0 - line(f.x), base = f => f.y1 - line(f.x);
  const above = Math.min(...rest.map(head)) - head(sign), below = base(sign) - Math.max(...rest.map(base));
  return above > tall * .02 && below > tall * .02 && above + below > tall * .08 && sign.w < middle(rest.map(f => f.w)) * 1.35;
}

/* ---------- Writing the row out for the reader ---------- */

const SIZE = 40; // height given to the figures

// Copies some shapes of the picture in black on white. Ink and paper tones are set along the way, so shadows disappear.
function copyShapes({ grey, w, h }, light, owner, count, wanted, tall) {
  const mine = new Uint8Array(count + 1);
  for (const shape of wanted) mine[shape.id] = 1;
  const x0 = Math.max(0, Math.min(...wanted.map(s => s.x0)) - 3), x1 = Math.min(w, Math.max(...wanted.map(s => s.x1)) + 3);
  const y0 = Math.max(0, Math.min(...wanted.map(s => s.y0)) - 3), y1 = Math.min(h, Math.max(...wanted.map(s => s.y1)) + 3);
  const wide = x1 - x0, high = y1 - y0, tone = p => light ? 1 - grey[p] : grey[p];
  const ink = new Float64Array(wide + 1), inks = new Float64Array(wide + 1), paper = new Float64Array(wide + 1), papers = new Float64Array(wide + 1);
  for (let x = 0; x < wide; x++) {
    let a = 0, an = 0, b = 0, bn = 0;
    for (let y = y0; y < y1; y++) {
      const p = y * w + x + x0;
      if (mine[owner[p]]) { a += tone(p); an++; } else if (!owner[p]) { b += tone(p); bn++; }
    }
    ink[x + 1] = ink[x] + a; inks[x + 1] = inks[x] + an; paper[x + 1] = paper[x] + b; papers[x + 1] = papers[x] + bn;
  }
  const canvas = document.createElement('canvas');
  canvas.width = wide;
  canvas.height = high;
  const pen = canvas.getContext('2d'), image = pen.createImageData(wide, high), pixels = image.data.fill(255);
  for (let x = 0; x < wide; x++) {
    const a = Math.max(0, Math.round(x - tall * .8)), b = Math.min(wide, Math.round(x + tall * .8) + 1);
    const black = (ink[b] - ink[a]) / (inks[b] - inks[a] || 1), white = papers[b] > papers[a] ? (paper[b] - paper[a]) / (papers[b] - papers[a]) : 1;
    for (let y = 0; y < high; y++) {
      const px = x + x0, py = y + y0, p = py * w + px;
      if (!mine[owner[p]]) { // keep the soft edge around the wanted shapes, and nothing that belongs to others
        let near = false, others = owner[p] > 0;
        for (let j = Math.max(0, py - 2); !others && j <= py + 2 && j < h; j++) for (let i = Math.max(0, px - 2); i <= px + 2 && i < w; i++) {
          const id = owner[j * w + i];
          if (mine[id]) near = true; else if (id) others = true;
        }
        if (others || !near) continue;
      }
      const at = (y * wide + x) * 4;
      pixels[at] = pixels[at + 1] = pixels[at + 2] = between((tone(p) - black) / Math.max(white - black, .05) * 1.1, 0, 1) * 255;
    }
  }
  pen.putImageData(image, 0, 0);
  return { canvas, x0, y0 };
}

// The usual width of a figure, leaving out the narrow 1s.
function usualWidth(figures) {
  const widest = Math.max(...figures.filter(f => f.w < f.h * .85).map(f => f.w)); // wider ones are two that touch
  return middle(figures.map(f => f.w).filter(w => w > widest * .65));
}

// How many figures a shape holds, going by its width: touching ones make a single wide shape.
const figuresIn = (shape, usual) => (shape.w + usual * .12) / (usual * 1.12);

// The row on its own: level, black on white, always the same size, with small cents written out (129⁹⁹ -> 129.99).
// Also tells how many characters there are and how many of them follow the last dot or comma,
// to check what the reader says. Null when part of the number seems to be missing.
function writeRow(row, skip, margin, widen, lean) {
  const { picture, owner, shapes, tall, tilt, line, x1: end } = row, figures = row.figures.slice(skip), x0 = figures[0].x0;
  const close = shapes.filter(s => !s.edge && !row.figures.includes(s) && s.x > (skip ? row.figures[0].x1 : x0) && s.y0 > line(s.x) - tall * .75 && s.y1 < line(s.x) + tall * .85).sort((a, b) => a.x0 - b.x0);
  const marks = close.filter(s => isMark(s, tall) && s.y > line(s.x) + tall * .18);

  // Smaller figures right after the row: cents, if there are two of them and they are raised or follow a mark.
  const small = [];
  let reach = end;
  for (const s of close) {
    if (s.x < end || s.h < tall * .3 || s.w < s.h * .12 || marks.includes(s) && s.h < tall * .4) continue;
    if (s.x0 > reach + tall * .7) break;
    small.push(s);
    reach = s.x1;
  }
  // Something tall enough to be one more figure stands right next to the row, maybe cut by the frame:
  // better no number than half of one.
  if (shapes.some(s => !row.figures.includes(s) && s.h > tall * .5 && s.h < tall * 1.6 && s.w < tall * 1.2 && s.w > s.h * .04 && Math.abs(s.y - line(s.x)) < tall * .45
    && !small.includes(s) && (Math.abs(s.x0 - end) < tall * .4 || (!skip && Math.abs(x0 - s.x1) < tall * .4)))) return null;
  const mark = marks.find(m => m.x > end && m.x0 < end + tall * .6);
  let cents = null;
  if (small.length === 1 || small.length === 2) {
    const size = middle(small.map(s => s.h)), wide = reach - small[0].x0, shape = middle(figures.map(f => f.w / f.h));
    const foot = middle(figures.map(f => f.y1 - line(f.x))), head = middle(figures.map(f => f.y0 - line(f.x)));
    const raised = small.every(s => s.y1 - line(s.x) < foot - tall * .22 && s.y0 - line(s.x) < head + tall * .16);
    if (size < tall * .8 && (raised || mark) && wide < size * 2.4 && (small.length === 2 || wide > size * shape * 1.6)) {
      cents = { size, wide, x0: small[0].x0, y0: Math.min(...small.map(s => s.y0)), shapes: small };
    }
  }
  const dash = close.some(s => s.x > end && s.x0 < end + tall * 1.2 && s.h < tall * .3 && s.w > s.h * 1.3);
  if (mark && !cents && !dash) return null; // "129." with nothing after it

  const inner = marks.filter(m => m.x < end && Math.min(m.w, m.h) > tall * .08), body = [...figures, ...inner];
  // Pieces between the figures that are no dot or comma: a figure came out broken.
  if (close.some(s => s.x < end && !inner.includes(s) && s.ink > tall * tall * .012 && Math.abs(s.y - line(s.x)) < tall * .5
    && !figures.some(f => s.x0 >= f.x0 - 1 && s.x1 <= f.x1 + 1))) return null;
  const scale = SIZE / tall, edge = SIZE * margin, right = Math.max(...body.map(s => s.x1));
  const above = Math.max(tall / 2, ...body.map(s => line(s.x) - s.y0)) * scale, below = Math.max(tall / 2, ...body.map(s => s.y1 - line(s.x))) * scale;
  const usual = usualWidth(figures), stretch = between(widen * tall / usual, 1, 1.6), centsWide = cents ? cents.wide * SIZE / cents.size + SIZE * .55 : 0;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(((right - x0) * scale + centsWide + lean * (above + below)) * stretch + edge * 2);
  canvas.height = Math.ceil(above + below + edge * 2);
  const pen = canvas.getContext('2d');
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.fillStyle = '#000';
  pen.imageSmoothingQuality = 'high';
  pen.globalCompositeOperation = 'darken';
  pen.translate(edge, edge + above);
  pen.scale(stretch, 1);
  pen.transform(1, 0, -lean, 1, lean * below, 0);
  const main = copyShapes(picture, row.light, owner, shapes.length, body, tall);
  pen.save();
  pen.rotate(-Math.atan(tilt));
  pen.scale(scale, scale);
  pen.drawImage(main.canvas, main.x0 - x0, main.y0 - line(x0));
  pen.restore();
  if (cents) {
    const copy = copyShapes(picture, row.light, owner, shapes.length, cents.shapes, cents.size);
    pen.translate((right - x0) * scale, -SIZE / 2);
    pen.fillRect(SIZE * .16, SIZE * .85, SIZE * .15, SIZE * .15);
    pen.translate(SIZE * .5, 0);
    pen.scale(SIZE / cents.size, SIZE / cents.size);
    pen.drawImage(copy.canvas, copy.x0 - cents.x0, copy.y0 - cents.y0);
  }
  const count = list => list.reduce((sum, f) => sum + Math.max(1, Math.round(figuresIn(f, usual))), 0);
  const lastMark = inner.length ? Math.max(...inner.map(m => m.x)) : null;
  return {
    canvas,
    cents: !!cents,
    characters: count(figures) + (cents ? 2 : 0),
    afterMark: cents ? 2 : lastMark === null ? null : count(figures.filter(f => f.x > lastMark))
  };
}

/* ---------- From text to amount ---------- */

// "1,299.00", "1.299,00", "12.500", "99,75" -> number, or null when it can't be a price
function toNumber(text) {
  const groups = text.split(/[.,]/);
  // One or two digits after the last mark are cents. Three are thousands, whichever mark was read:
  // prices hardly ever have three decimals.
  const cents = groups.length > 1 && groups[groups.length - 1].length <= 2 ? groups.pop() : '';
  if (groups.length > 1 && (groups[0].length > 3 || groups.slice(1).some(group => group.length !== 3))) return null;
  const whole = groups.join('');
  if (!whole || whole.length > 10 || (whole.length > 1 && whole[0] === '0')) return null;
  return Number(`${whole}.${cents || 0}`) || null;
}

// The amount in what the reader made of a row, or null if any figure is left over.
// `afterMark`, when known, places the dot better than the reader does.
function amountIn(text, afterMark, signSeen) {
  if (afterMark !== null) text = text.replace(/(\d) (?=[\d.,\s]+$)/g, '$1'); // the dot may have been read as a space
  const match = text.match(/\d[\d.,]*(?: \d{3}(?!\d)[.,\d]*)*/);
  if (!match) return null;
  const before = text.slice(0, match.index), after = text.slice(match.index + match[0].length), digits = digitsIn(match[0]);
  if (/\d/.test(after) || /^\s*%/.test(after) || /^[a-z\u00a2]$/i.test(after) || /[.,]\s*$/.test(before)) return null; // a discount, or not all of it
  // A lone digit without a currency sign is more likely a stain than a price.
  if (digits.length < 2 && !signSeen && !/[^\d\s.,]\s*$/.test(before)) return null;
  const decimals = afterMark === null ? 0 : afterMark - after.replace(/[\s.,]/g, '').length;
  let value;
  if (decimals < 1) value = /[.,]$/.test(match[0]) ? null : toNumber(match[0].replace(/ /g, ''));
  else if (decimals > 3 || decimals >= digits.length) value = null;
  else value = toNumber(decimals === 3 ? digits : `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`);
  return value === null ? null : { value, digits };
}

// In heavy narrow letters 1 and 7 get mixed up. A 7 is as wide as the other figures, its top bar takes up
// that width and its foot stands further left; a 1 is narrow, or widest at the foot, and stands on the right.
function fixSevens(text, row, figures) {
  const places = [...text].map((c, i) => /[\s.,]/.test(c) ? -1 : i).filter(i => i >= 0);
  if (places.length < figures.length || !/[17\\/|]/.test(text)) return text; // some are touching: can't tell which is which
  const usual = usualWidth(figures), characters = [...text];
  figures.forEach((f, i) => {
    const read = characters[places[i]];
    if (/[\\/|]/.test(read) && f.w < f.h * .28 && /^[\d\s.,\\/|]+$/.test(text)) characters[places[i]] = '1'; // a mere line among figures
    if (read !== '1' && read !== '7') return;
    const [top, waist, foot] = reaches(row, f, [.04, .16], [.45, .7], [.8, .97]).map(span => ({ ...span, wide: span.right - span.left }));
    if (read === '1' && f.w > usual * .8 && top.wide > .75 && waist.wide < top.wide * .75) characters[places[i]] = '7';
    if (read === '7' && f.w < usual * .85 && foot.right > .92 && top.wide < .8) characters[places[i]] = '1';
  });
  return characters.join('');
}

// Whether a shape sticks out at the foot, as a figure touching a dot does.
function dotAtFoot(row, shape) {
  const [body, foot] = reaches(row, shape, [0, .8], [.84, 1]);
  return foot.right - body.right > .08 || body.left - foot.left > .08;
}

// Whether what was read agrees with the shapes it was read from: as many characters as there is room for,
// and no shape with room for an unseen dot, as "4." in 4.99.
function agreesWithShapes(text, row, figures, { characters, afterMark, cents }) {
  const read = text.replace(/[\s.,]/g, ''), body = cents ? read.slice(0, -2) : read;
  const dotless = afterMark === null && !/[.,]/.test(text) && digitsIn(text).length > 2;
  if (body.length === figures.length) { // one shape each: every figure must be about as wide as the others
    const wides = figures.filter((_, i) => /[02-9]/.test(body[i])), usual = middle(wides.map(f => f.w));
    return wides.every(f => figuresIn(f, usual) < (dotless && dotAtFoot(row, f) ? 1.2 : 1.5));
  }
  if (read.length !== characters) return false;
  const usual = Math.min(...figures.slice(/^\D/.test(text) ? 1 : 0).filter(f => f.w > f.h * .42).map(f => f.w));
  return !dotless || figures.every((f, i) => {
    const holds = figuresIn(f, usual);
    return holds < 1.2 || (i === 0 && holds < 1.6) || Math.abs(holds - Math.round(holds)) < .2;
  });
}

// Two ways of writing a row, in turns: what one makes hard to read, the other may not.
// Both lean the figures a little to the right: the reader copes well with that, and badly with figures
// that lean to the left or are crooked, as those of price guns and rubber stamps often are.
const WAYS = [[.3, .62, .1], [.3, .75, .15]]; // margin, least width of a figure and lean, for a height of 1

async function readRow(reader, row, skip, turn) {
  const written = writeRow(row, skip, ...WAYS[turn % WAYS.length]);
  if (!written) return { text: '', amount: null, sure: 0 };
  const { data } = await reader.recognize(written.canvas, {}, { text: true, blocks: false });
  const figures = row.figures.slice(skip), text = fixSevens(data.text.trim(), row, figures);
  return { text, amount: agreesWithShapes(text, row, figures, written) ? amountIn(text, written.afterMark, skip > 0) : null, sure: data.confidence, ...written };
}

const SURE = 60;

// The price inside `area` of a video or picture as { value, digits }, or null when there is none or it isn't clear.
async function readPrice(reader, source, area, turn = 0) {
  const picture = greysOf(source, area);
  const rows = inkIn(picture).flatMap((ink, i) => rowsOf(shapesOf(ink, picture.w, picture.h), picture.w, picture.h).map(row => ({ ...row, light: i === 1 })));
  const unclear = [];
  for (const candidate of rows.sort((a, b) => b.score - a.score).slice(0, 3)) {
    const x = (candidate.figures[0].x0 + candidate.x1) / 2;
    if (unclear.some(r => Math.abs(candidate.line(x) - r.line(x)) < r.tall && x > r.figures[0].x0 - r.tall * 2 && x < r.x1 + r.tall * 2)) continue; // more of the same number
    const row = lookCloser(picture, candidate);
    const signed = startsWithSign(row);
    let seen = await readRow(reader, row, signed ? 1 : 0, turn);
    // The reader doesn't know the ₱ sign, which makes it doubt the whole row: try again without the first shape.
    if (!signed && seen.sure < SURE && row.figures.length > 2 && !markAfterFirst(row) && digitsIn(seen.text).length < seen.characters) {
      const again = await readRow(reader, row, 1, turn);
      if (again.amount && again.sure >= SURE && digitsIn(again.text) === digitsIn(seen.text)) seen = again;
    }
    if (seen.amount && seen.sure >= SURE) return seen.amount;
    if (!seen.canvas) {
      if (row.figures.length > 1) unclear.push(candidate);
      continue;
    }
    // Mostly figures: this is the price, only not clear enough yet. Smaller rows would mislead.
    if (row.figures.length > 1 && digitsIn(seen.text).length * 2 > seen.text.length) return null;
  }
  return null;
}

/* ---------- The reader ---------- */

const READER_CACHE = 'reader-7.0.0'; // change it together with the files in reader/
const READER_SIZE = 7e6; // bytes, only for the progress shown
const READER_SETTINGS = { tessedit_pageseg_mode: '13', user_defined_dpi: '200' }; // 13: a single row, taken as it is

// Older phones lack the fast instructions (SIMD) and need the plain engine.
const fastEngine = typeof WebAssembly === 'object' && WebAssembly.validate(new Uint8Array(
  [0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
const READER_FILES = [
  'reader/tesseract.min.js',
  'reader/worker.min.js',
  `reader/tesseract-core${fastEngine ? '-simd' : ''}-lstm.wasm.js`,
  'reader/eng.traineddata.gz'
];

let readerFiles = null, readerWorker = null; // promises, shared by whoever asks while they are under way
let onProgress = () => {};

// The saved files, downloading and saving whichever are missing.
function getReaderFiles() {
  if (readerFiles) return readerFiles;
  let received = 0;
  readerFiles = (async () => {
    const cache = await caches.open(READER_CACHE).catch(() => null);
    return Promise.all(READER_FILES.map(async file => {
      const saved = cache && await cache.match(file);
      if (saved) {
        const blob = await saved.blob();
        received += blob.size;
        return blob;
      }
      const response = await fetch(file);
      if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
      const pieces = [];
      for (const stream = response.body.getReader(); ;) {
        const { done, value: piece } = await stream.read();
        if (done) break;
        pieces.push(piece);
        received += piece.length;
        onProgress(Math.min(99, Math.round(received / READER_SIZE * 100)));
      }
      const blob = new Blob(pieces);
      if (cache) await cache.put(file, new Response(blob)).catch(() => {});
      return blob;
    }));
  })();
  readerFiles.catch(() => { readerFiles = null; });
  return readerFiles;
}

function startReader() {
  if (readerWorker) return readerWorker;
  readerWorker = (async () => {
    const [library, worker, engine, model] = await getReaderFiles();
    const urls = [];
    const link = (...parts) => {
      const url = URL.createObjectURL(new Blob(parts, { type: 'text/javascript' }));
      urls.push(url);
      return url;
    };
    if (!window.Tesseract) await new Promise((done, failed) => {
      const script = document.createElement('script');
      script.onload = done;
      script.onerror = failed;
      script.src = link(library);
      document.head.append(script);
    });
    // The worker normally downloads its engine and model. Here it gets both ready made, so it also starts offline.
    const code = link(`{ const get = self.fetch; self.fetch = () => get('${link(model)}'); }\n`, engine, '\n', worker);
    const ready = await Tesseract.createWorker('eng', 1, { workerPath: code, workerBlobURL: false, langPath: '.', cacheMethod: 'none' });
    await ready.setParameters(READER_SETTINGS);
    urls.forEach(URL.revokeObjectURL);
    return ready;
  })();
  readerWorker.catch(() => { readerWorker = null; });
  return readerWorker;
}

// One look can be wrong. A number counts once two of the last three agree on its figures and the other saw no different ones.
// If one of the latest saw a dot that others missed (4.99, 499), the dot is right: it is easily lost, hardly ever made up.
function agreed(looks) {
  const recent = looks.slice(-3).filter(Boolean), same = look => look && look.digits === recent[0].digits;
  return recent.length > 1 && recent.every(same) ? Math.min(...looks.slice(-4).filter(same).map(look => look.value)) : null;
}

/* ---------- Camera screen ---------- */

const camera = $('camera'), video = $('camera-video');
const codeButtons = [...$('camera-codes').children];
let session = 0; // goes up whenever the camera starts or stops, so older work knows it is over
let stream = null;
let pricedIn = 'PHP'; // currency of the price in front of the camera
let price = null; // last number read

function showCamera(message) {
  for (const button of codeButtons) button.setAttribute('aria-pressed', button.dataset.code === pricedIn);
  camera.classList.toggle('found', price !== null);
  $('camera-use').disabled = price === null;
  $('camera-number').hidden = price === null;
  if (price !== null) {
    $('camera-number').textContent = `${format(price)}\u00a0${pricedIn}`;
    message = CODES.filter(code => code !== pricedIn).map(code => `=\u00a0${format(convert(price, pricedIn, code))}\u00a0${code}`).join(' ');
    if (card.on && pricedIn !== 'ARS') message += ` ${T.withCard}`; // ARS comes last
  }
  if (message) $('camera-note').textContent = message;
}

// The part of the video that shows inside the frame.
function framedArea() {
  const shown = video.getBoundingClientRect(), frame = $('camera-frame').getBoundingClientRect();
  const { videoWidth, videoHeight } = video;
  const scale = Math.max(shown.width / videoWidth, shown.height / videoHeight); // as object-fit: cover does
  return {
    x: (frame.left - shown.left - (shown.width - videoWidth * scale) / 2) / scale,
    y: (frame.top - shown.top - (shown.height - videoHeight * scale) / 2) / scale,
    w: frame.width / scale,
    h: frame.height / scale
  };
}

async function startCamera() {
  stopCamera();
  const mine = session;
  const over = () => mine !== session;
  const reader = startReader();
  reader.catch(() => {});
  onProgress = percent => { if (!over()) showCamera(percent < 99 ? T.cameraLoading(percent) : T.cameraStarting); };
  showCamera(T.cameraStarting);
  try {
    const opened = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }
    });
    if (over()) return opened.getTracks().forEach(track => track.stop());
    stream = opened;
    video.srcObject = stream;
    await video.play();
  } catch (error) {
    if (!over()) { onProgress = () => {}; showCamera(error.name === 'NotAllowedError' ? T.cameraDenied : T.cameraMissing); }
    return;
  }
  let ready;
  try {
    ready = await reader;
  } catch {
    if (!over()) showCamera(navigator.onLine ? T.cameraFailed : T.cameraOffline);
    return;
  }
  if (over()) return;
  showCamera(T.cameraHint);

  let looks = [];
  for (let turn = 0; !over(); turn++) {
    let seen, timer;
    try {
      const tooLong = new Promise((_, stop) => { timer = setTimeout(stop, 20000, new Error('The reader stopped answering')); });
      seen = await Promise.race([readPrice(ready, video, framedArea(), turn), tooLong]);
    } catch {
      readerWorker = null; // a new one starts when the camera is opened again
      ready.terminate();
      if (!over()) showCamera(T.cameraFailed);
      return;
    } finally {
      clearTimeout(timer);
    }
    if (over()) return;
    looks = [...looks.slice(-3), seen];
    const value = agreed(looks);
    if (value !== null && value !== price) { price = value; showCamera(); }
    await new Promise(requestAnimationFrame);
  }
}

function stopCamera() {
  session++;
  if (stream) stream.getTracks().forEach(track => track.stop());
  stream = null;
  video.srcObject = null;
}

if (camera.showModal && navigator.mediaDevices && navigator.mediaDevices.getUserMedia && typeof WebAssembly === 'object') {
  $('scan').hidden = false;
}
$('scan').addEventListener('click', () => {
  pricedIn = active;
  price = null;
  camera.showModal();
  startCamera();
});
$('camera-codes').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  pricedIn = button.dataset.code;
  showCamera();
});
$('camera-use').addEventListener('click', () => {
  fill(pricedIn, price);
  camera.close();
});
$('camera-close').addEventListener('click', () => camera.close());
camera.addEventListener('close', () => { if (!camera.open) stopCamera(); }); // this news can arrive after it was opened again

// Lets go of the camera while another app is in front.
document.addEventListener('visibilitychange', () => {
  if (!camera.open) return;
  if (document.hidden) { if (stream) stopCamera(); }
  else if (!stream) startCamera();
});

// Once installed, saves the reader ahead of time so the camera also works without internet.
if (isInstalled && !$('scan').hidden && !(navigator.connection && navigator.connection.saveData)) {
  setTimeout(() => { if (navigator.onLine) getReaderFiles().catch(() => {}); }, 5000);
}
