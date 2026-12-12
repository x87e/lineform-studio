
(() => {
  "use strict";

  const clamp = (x, low, high) => Math.max(low, Math.min(high, x));
  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = (x) => x * x * (3 - 2 * x);

  function hash(x, y, seed) {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) & 65535) / 32767.5 - 1;
  }

  function noise(line, y, seed) {
    const i = Math.floor(y);
    return mix(hash(line, i, seed), hash(line, i + 1, seed), smooth(y - i));
  }

  function getSource(image) {
    const ratio = Math.min(1, 2600 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const tone = new Uint8Array(canvas.width * canvas.height);
    const alpha = new Uint8Array(tone.length);
    for (let i = 0, p = 0; i < tone.length; i++, p += 4) {
      alpha[i] = data[p + 3];
      tone[i] = Math.round(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]);
    }
    return { tone, alpha, width: canvas.width, height: canvas.height };
  }

  function interpolate(values, source, x, y) {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const x1 = Math.min(x0 + 1, source.width - 1);
    const y1 = Math.min(y0 + 1, source.height - 1);
    return mix(
      mix(values[y0 * source.width + x0], values[y0 * source.width + x1], x - x0),
      mix(values[y1 * source.width + x0], values[y1 * source.width + x1], x - x0),
      y - y0
    );
  }

  function buildTone(settings) {
    const contrast = 2 ** (settings.contrast / 75);
    const black = Math.min(settings.blackPoint, settings.whitePoint - 1);
    const range = Math.max(1, settings.whitePoint - black);
    const gamma = 100 / settings.gamma;
    const mapped = new Float32Array(1024);
    for (let i = 0; i < mapped.length; i++) {
      const original = i / (mapped.length - 1);
      const light = settings.invert ? 1 - original : original;
      const adjustment = ((light - 0.5) * contrast + 0.5) * 255 + settings.brightness * 2.55;
      mapped[i] = (1 - clamp((adjustment - black) / range, 0, 1)) ** gamma;
    }
    return mapped;
  }

  function makeSampler(source, width, height, settings) {
    const factorX = source.width / width;
    const factorY = source.height / height;
    const mapped = buildTone(settings);
    const blur = settings.smoothing / 100;
    const read = (x, y) => interpolate(source.tone, source,
      clamp(x, 0, source.width - 1), clamp(y, 0, source.height - 1));
    return (x, y) => {
      const sx = clamp(x * factorX - 0.5, 0, source.width - 1);
      const sy = clamp(y * factorY - 0.5, 0, source.height - 1);
      let shade = read(sx, sy);
      if (blur > 0) {
        const radius = 0.6 + blur * 3;
        const local = (read(sx - radius, sy) + read(sx + radius, sy)
          + read(sx, sy - radius) + read(sx, sy + radius)) / 4;
        shade = mix(shade, local, blur * 0.72);
      }
      const opacity = interpolate(source.alpha, source, sx, sy) / 255;
      return mapped[Math.round(shade * (mapped.length - 1) / 255)] * opacity;
    };
  }

  function* screen(source, width, height, settings, sampleBudget, emit) {
    const pitch = settings.spacing;
    const sample = makeSampler(source, width, height, settings);
    const passes = settings.direction === "both" ? 2 : 1;
    const firstAngle = settings.angle + (settings.direction === "horizontal" ? 0 : 90);
    const halfWidth = width / 2;
    const halfHeight = height / 2;
    let checkpoint = 128;

    for (let pass = 0; pass < passes; pass++) {
      const angle = (firstAngle + (pass === 1 ? settings.crossAngle : 0)) * Math.PI / 180;
      const tx = Math.cos(angle);
      const ty = Math.sin(angle);
      const nx = -ty;
      const ny = tx;
      const band = Math.abs(nx) * halfWidth + Math.abs(ny) * halfHeight;
      const length = Math.abs(tx) * halfWidth + Math.abs(ty) * halfHeight;
      const lineCount = Math.ceil(band * 2 / pitch) + 5;
      const step = Math.max(1.15, pitch * 0.1, lineCount * (length + 2 * pitch) * 2 * passes / sampleBudget);
      const seed = settings.seed + pass * 977;
      const crossed = passes === 2 ? 0.68 : 1;
      const minimum = settings.minimum / 100;
      const thickness = settings.thickness / 100;
      const blob = settings.blob / 100;
      const wave = settings.wave / 100;
      const breakup = settings.breakup / 100;
      const wobble = settings.wobble / 100;
      const texture = settings.noise / 100;
      const baseOffset = pitch * settings.phase / 100;
      const rippleLength = Math.max(pitch * 10, Math.min(width, height) * 0.42);

      const lastLine = Math.ceil(band / pitch) + 2;
      for (let index = -lastLine; index <= lastLine; index++) {
        const baseline = index * pitch + baseOffset + hash(index, 0, seed) * wobble * pitch * 0.065;
        let edgeA = [];
        let edgeB = [];
        const flush = () => {
          if (edgeA.length > 2) emit(edgeA, edgeB);
          edgeA = [];
          edgeB = [];
        };

        for (let along = -length - 2 * pitch; along <= length + 2 * pitch; along += step) {
          const rhythm = along / pitch;
          if (--checkpoint === 0) {
            checkpoint = 128;
            const fraction = (along + length + 2 * pitch) / (2 * (length + 2 * pitch));
            yield (pass + (index + lastLine + fraction) / (2 * lastLine + 1)) / passes;
          }
          const ripple = wave ? Math.sin(along * 2 * Math.PI / rippleLength + index * 0.023) : 0;
          const across = baseline + wave * pitch * 1.65 * ripple
            + (wobble ? wobble * pitch * (0.15 * noise(index, rhythm / 4.8, seed + 5) + 0.075 * noise(index, rhythm / 1.5, seed + 11)) : 0);
          const x = halfWidth + along * tx + across * nx;
          const y = halfHeight + along * ty + across * ny;
          if (x < -pitch || x > width + pitch || y < -pitch || y > height + pitch) {
            flush();
            continue;
          }
          const dark = sample(x, y);
          const lobes = blob ? 0.103 * noise(index, rhythm / 0.32, seed + 17)
            + 0.078 * noise(index, rhythm / 0.67, seed + 23)
            + 0.039 * noise(index, rhythm / 0.14, seed + 31) : 0;
          const lobeStrength = blob ? 0.33 + 0.67 * Math.sin(dark * Math.PI) : 0;
          const fleck = texture ? texture * 0.18 * noise(index, rhythm / 0.115, seed + 37) : 0;
          const interruption = breakup && dark < 1 / 4.6 ? breakup * (1 - dark * 4.6)
            * (0.065 + 0.088 * noise(index, rhythm / 2.9, seed + 43)
              + 0.045 * noise(index, rhythm / 1.26, seed + 47)) : 0;
          const fill = clamp((minimum + dark * thickness + lobes * blob * lobeStrength + fleck - interruption) * crossed, 0, 1.36);
          const half = pitch * fill / 2;
          const rough = (blob * 0.13 + texture * 0.095) * pitch * clamp(fill * 2.4, 0.05, 1);
          const jagA = rough ? rough * noise(index, rhythm / 0.15, seed + 53) * 0.47 : 0;
          const jagB = rough ? rough * noise(index, rhythm / 0.19, seed + 59) * 0.49 : 0;
          const sideA = Math.max(0, half + jagA);
          const sideB = Math.max(0, half + jagB);
          if (half < 0.035) {
            if (edgeA.length) {
              edgeA.push(x, y);
              edgeB.push(x, y);
            }
            flush();
            edgeA.push(x, y);
            edgeB.push(x, y);
            continue;
          }
          edgeA.push(x - nx * sideA, y - ny * sideA);
          edgeB.push(x + nx * sideB, y + ny * sideB);
        }
        flush();
      }
    }
  }

  async function trace(source, frame, settings, options, emit) {
    const { signal, progress = () => {}, sampleBudget = 180000 } = options;
    signal?.throwIfAborted();
    let sliceStarted = performance.now();
    for (const position of screen(source, frame.width, frame.height, settings, sampleBudget, emit)) {
      if (performance.now() - sliceStarted < 8) continue;
      progress(position * 0.9);
      await new Promise(resolve => setTimeout(resolve, 0));
      signal?.throwIfAborted();
      sliceStarted = performance.now();
    }
    progress(0.9);
    signal?.throwIfAborted();
  }

  function rects(geometry) {
    const { canvasWidth, canvasHeight, imageWidth, imageHeight, offsetX, offsetY } = geometry;
    return {
      x: (canvasWidth - imageWidth) / 2 + offsetX,
      y: (canvasHeight - imageHeight) / 2 + offsetY,
      width: imageWidth,
      height: imageHeight
    };
  }

  function grain(width, height, strength, seed, emit) {
    if (strength === 0) return;
    const pitch = Math.max(3.2, Math.sqrt(width * height / 29000));
    const size = pitch * (0.12 + strength * 0.004);
    for (let y = 0, row = 0; y < height; y += pitch, row++) {
      for (let x = 0, column = 0; x < width; x += pitch, column++) {
        const choice = hash(column, row, seed + 197);
        if (Math.abs(choice) < 0.45) continue;
        emit(x + (hash(column, row, seed + 199) + 1) * pitch / 2,
          y + (hash(column, row, seed + 211) + 1) * pitch / 2, size, choice > 0);
      }
    }
  }

  function drawOriginal(canvas, image, geometry, scale) {
    const { canvasWidth: w, canvasHeight: h } = geometry;
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext("2d");
    ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
    const frame = rects(geometry);
    ctx.drawImage(image, frame.x, frame.y, frame.width, frame.height);
  }

  async function draw(canvas, source, geometry, settings, scale = 1, options = {}) {
    const { canvasWidth: w, canvasHeight: h } = geometry;
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext("2d");
    ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
    if (!settings.transparent) {
      ctx.fillStyle = settings.paperColor;
      ctx.fillRect(0, 0, w, h);
    }
    const frame = rects(geometry);
    ctx.save();
    ctx.translate(frame.x, frame.y);
    ctx.beginPath();
    ctx.rect(0, 0, frame.width, frame.height);
    ctx.clip();
    const path = new Path2D();
    await trace(source, frame, settings, options, (a, b) => {
      path.moveTo(a[0], a[1]);
      for (let i = 2; i < a.length; i += 2) path.lineTo(a[i], a[i + 1]);
      for (let i = b.length - 2; i >= 0; i -= 2) path.lineTo(b[i], b[i + 1]);
      path.closePath();
    });
    ctx.fillStyle = settings.inkColor;
    ctx.fill(path);
    ctx.restore();
    if (!settings.transparent && settings.grain) {
      const light = new Path2D();
      const dark = new Path2D();
      grain(w, h, settings.grain, settings.seed, (x, y, size, bright) => {
        (bright ? light : dark).rect(x, y, size, size);
      });
      ctx.globalAlpha = settings.grain / 420;
      ctx.fillStyle = "#ffffff";
      ctx.fill(light);
      ctx.fillStyle = "#000000";
      ctx.fill(dark);
      ctx.globalAlpha = 1;
    }
    return { path, frame, w, h };
  }

  function blendStops(settings) {
    const center = settings.blendPosition / 100;
    const width = settings.blendWidth / 100;
    const left = settings.blendSide === "left";
    if (!width) return [[0, +left], [center, +left], [center, +!left], [1, +!left]];

    const start = center - width / 2;
    const curve = t => {
      if (settings.blendEase === "smooth") return smooth(t);
      if (settings.blendEase === "in") return t * t;
      if (settings.blendEase === "out") return 1 - (1 - t) ** 2;
      return t;
    };
    const at = x => {
      const t = clamp((x - start) / width, 0, 1);
      return [x, 1 - curve(left ? t : 1 - t)];
    };
    const stops = [at(0)];
    for (let i = 0; i <= 16; i++) {
      const x = start + width * i / 16;
      if (x > 0 && x < 1) stops.push(at(x));
    }
    stops.push(at(1));
    return stops;
  }

  function maskCanvas(canvas, stops, inverse) {
    const ctx = canvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const gradient = ctx.createLinearGradient(0, 0, canvas.width, 0);
    for (const [x, alpha] of stops) gradient.addColorStop(x, "rgba(0,0,0," + (inverse ? 1 - alpha : alpha) + ")");
    ctx.globalCompositeOperation = "destination-in";
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = "source-over";
  }

  function copy(target, image) {
    if (target.width !== image.width) target.width = image.width;
    if (target.height !== image.height) target.height = image.height;
    const ctx = target.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, target.width, target.height);
    ctx.drawImage(image, 0, 0);
  }

  function strokeTint(settings, stops) {
    const intensity = settings.blendStroke || 0;
    const amount = Math.abs(intensity) / 100;
    const color = intensity > 0 ? "#000000" : settings.transparent ? "#ffffff" : settings.paperColor;
    if (settings.blendSolidStrokes) {
      // Cut off the ink at the original-side edge of the transition.
      // The photo and paper still use the chosen easing.
      const originalLeft = settings.blendSide === "left";
      const edge = clamp((settings.blendPosition + (originalLeft ? -1 : 1) * settings.blendWidth / 2) / 100, 0, 1);
      const before = originalLeft ? 0 : 1;
      const after = 1 - before;
      const channels = settings.inkColor.slice(1).match(/../g);
      const target = color.slice(1).match(/../g);
      const ink = "#" + channels.map((hex, i) =>
        Math.round(mix(parseInt(hex, 16), parseInt(target[i], 16), amount)).toString(16).padStart(2, "0")
      ).join("");
      return { color: ink, stops: [[0, before], [edge, before], [edge, after], [1, after]] };
    }
    if (!intensity) return null;
    return {
      color,
      stops: stops.map(([x, original]) => [x, (1 - original) * amount])
    };
  }

  function tintStrokes(canvas, settings, ink, stops = blendStops(settings)) {
    const tint = strokeTint(settings, stops);
    if (!tint || !ink) return;
    const { path, frame, w, h } = ink;
    const ctx = canvas.getContext("2d");
    const channels = tint.color.slice(1).match(/../g).map(hex => parseInt(hex, 16)).join(",");
    ctx.save();
    ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
    ctx.translate(frame.x, frame.y);
    ctx.beginPath();
    ctx.rect(0, 0, frame.width, frame.height);
    ctx.clip();
    const gradient = ctx.createLinearGradient(-frame.x, 0, w - frame.x, 0);
    for (const [x, alpha] of tint.stops) gradient.addColorStop(x, "rgba(" + channels + "," + alpha + ")");
    ctx.fillStyle = gradient;
    ctx.fill(path);
    ctx.restore();
  }

  function compose(target, original, halftone, settings, scratch, ink) {
    const stops = blendStops(settings);
    if (target !== halftone) copy(target, halftone);
    if (scratch !== original) copy(scratch, original);
    maskCanvas(target, stops, true);
    maskCanvas(scratch, stops, false);
    const ctx = target.getContext("2d");
    ctx.globalCompositeOperation = "lighter";
    ctx.drawImage(scratch, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    tintStrokes(target, settings, ink, stops);
  }

  async function blendExport(canvas, photo, geometry, settings, { signal, progress }) {
    const { width, height } = canvas;
    const stops = blendStops(settings);
    const frame = rects(geometry);
    const ctx = canvas.getContext("2d");
    const tile = document.createElement("canvas");
    const rows = Math.max(1, Math.min(512, Math.floor(1_000_000 / width)));
    tile.width = width;
    tile.height = Math.min(rows, height);
    const layer = tile.getContext("2d");
    maskCanvas(canvas, stops, true);
    try {
      for (let y = 0; y < height; y += rows) {
        signal.throwIfAborted();
        const count = Math.min(rows, height - y);
        layer.setTransform(1, 0, 0, 1, 0, 0);
        layer.clearRect(0, 0, tile.width, tile.height);
        layer.setTransform(width / geometry.canvasWidth, 0, 0, height / geometry.canvasHeight, 0, -y);
        layer.drawImage(photo, frame.x, frame.y, frame.width, frame.height);
        maskCanvas(tile, stops, false);
        ctx.globalCompositeOperation = "lighter";
        ctx.drawImage(tile, 0, 0, width, count, 0, y, width, count);
        ctx.globalCompositeOperation = "source-over";
        progress((y + count) / height);
        if (y + count < height) await new Promise(resolve => setTimeout(resolve, 0));
      }
    } finally {
      tile.width = tile.height = 1;
    }
  }

  function flatten(canvas) {
    const ctx = canvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = "source-over";
  }

  async function svg(source, geometry, settings, options = {}) {
    const { canvasWidth: w, canvasHeight: h } = geometry;
    const frame = rects(geometry);
    const round = (x) => Number(x.toFixed(2));
    const strips = [];
    await trace(source, frame, settings, options, (a, b) => {
      const coordinates = [];
      for (let i = 0; i < a.length; i += 2) coordinates.push(round(a[i]) + " " + round(a[i + 1]));
      for (let i = b.length - 2; i >= 0; i -= 2) coordinates.push(round(b[i]) + " " + round(b[i + 1]));
      strips.push("M" + coordinates.join(" ") + "Z");
    });
    const background = settings.transparent ? "" : '<rect width="100%" height="100%" fill="' + settings.paperColor + '"/>';
    const texture = ["", ""];
    if (!settings.transparent && settings.grain) {
      grain(w, h, settings.grain, settings.seed, (x, y, size, bright) => {
        texture[Number(bright)] += "M" + round(x) + " " + round(y) + "h" + round(size) + "v" + round(size) + "h-" + round(size) + "Z";
      });
    }
    const strokeCoordinates = strips.join("");
    const positionedStrokes = fill => '<g transform="translate(' + frame.x + " " + frame.y
      + ')" clip-path="url(#image-area)"><use href="#ink-strokes" fill="' + fill + '"/></g>';
    const ink = background + positionedStrokes(settings.inkColor)
      + (texture[0] ? '<g opacity="' + settings.grain / 420 + '"><path fill="#000000" d="' + texture[0]
        + '"/><path fill="#ffffff" d="' + texture[1] + '"/></g>' : "");
    let masks = "";
    let artwork = ink;
    if (options.originalUrl) {
      const stops = blendStops(settings);
      const makeMask = (id, inverse) => '<linearGradient id="' + id + '-fade">' + stops.map(([x, opacity]) =>
        '<stop offset="' + x + '" stop-color="white" stop-opacity="' + (inverse ? 1 - opacity : opacity) + '"/>'
      ).join("") + '</linearGradient><mask id="' + id + '" maskUnits="userSpaceOnUse" x="0" y="0" width="' + w
        + '" height="' + h + '"><rect width="' + w + '" height="' + h + '" fill="url(#' + id + '-fade)"/></mask>';
      masks = makeMask("ink-mask", true) + makeMask("photo-mask", false);
      artwork = '<g style="isolation:isolate"><g mask="url(#ink-mask)">' + ink + '</g>'
        + '<image width="' + w + '" height="' + h + '" preserveAspectRatio="none" href="' + options.originalUrl
        + '" mask="url(#photo-mask)" style="mix-blend-mode:plus-lighter"/></g>';
      const tint = strokeTint(settings, stops);
      if (tint) {
        masks += '<linearGradient id="stroke-intensity" gradientUnits="userSpaceOnUse" x1="' + -frame.x
          + '" x2="' + (w - frame.x) + '" y1="0" y2="0">'
          + tint.stops.map(([x, opacity]) => '<stop offset="' + x + '" stop-color="' + tint.color
            + '" stop-opacity="' + opacity + '"/>').join("") + '</linearGradient>';
        artwork += positionedStrokes("url(#stroke-intensity)");
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + " " + h + '">'
      + '<defs><clipPath id="image-area"><rect width="' + frame.width + '" height="' + frame.height + '"/></clipPath>'
      + '<path id="ink-strokes" d="' + strokeCoordinates + '"/>'
      + '<clipPath id="canvas-area"><rect width="' + w + '" height="' + h + '"/></clipPath>' + masks + '</defs>'
      + '<g clip-path="url(#canvas-area)">' + artwork + '</g></svg>';
  }

  window.Lineform = { clamp, getSource, rects, drawOriginal, draw, svg, blendStops, copy, compose, blendExport, tintStrokes, flatten };
})();

