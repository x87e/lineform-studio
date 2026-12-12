
(() => {
  "use strict";
  const engine = window.Lineform;
  const { clamp } = engine;
  const $ = id => document.getElementById(id);
  const all = selector => [...document.querySelectorAll(selector)];
  const maxSide = 8192;
  const maxPixels = 24_000_000;
  const initial = {
    direction: "vertical", angle: 0, crossAngle: 90, spacing: 34, thickness: 88, minimum: 2.5,
    blob: 93, breakup: 59, wave: 0, wobble: 40, phase: 25, brightness: 0, contrast: 8,
    gamma: 79, blackPoint: 35, whitePoint: 185, noise: 5, grain: 15, smoothing: 9, seed: 42,
    inkColor: "#121113", paperColor: "#deded5", transparent: false, invert: false,
    blendEnabled: false, blendSide: "left", blendPosition: 50, blendWidth: 22, blendEase: "smooth",
    blendStroke: 0, blendSolidStrokes: false
  };
  const presets = {
    threads: ["Ink threads", {}],
    clean: ["Clean lines", { direction: "horizontal", angle: 33, spacing: 12, thickness: 95, minimum: 0, blob: 0, breakup: 0, wobble: 0, gamma: 104, whitePoint: 223, blackPoint: 13, contrast: 0, noise: 0, grain: 0, paperColor: "#f4f0e8" }],
    cross: ["Crosshatch", { direction: "both", angle: 45, spacing: 17, thickness: 82, minimum: 0, blob: 17, breakup: 11, wobble: 11, gamma: 91, whitePoint: 211, blackPoint: 20, grain: 7, paperColor: "#ede8dd" }],
    news: ["Newsprint", { direction: "horizontal", spacing: 9, thickness: 84, minimum: 0, blob: 42, breakup: 20, wobble: 12, gamma: 111, whitePoint: 230, blackPoint: 23, noise: 17, grain: 34, paperColor: "#e5d7bd" }]
  };
  const groups = {
    pattern: [
      ["angle", "Angle (°)", -180, 180, 1, "Rotation relative to the chosen direction."],
      ["crossAngle", "Crossing angle (°)", 5, 175, 1, "Angle between the two sets of lines."],
      ["spacing", "Line spacing (px)", 3, 200, 1, "Distance between lines in output pixels."],
      ["thickness", "Line thickness (%)", 0, 135, 1, "Darkest stroke width as a percentage of spacing."],
      ["minimum", "Minimum stroke", 0, 30, 0.5, "Ink preserved in the brightest areas."],
      ["blob", "Blob amount", 0, 150, 1, "Makes strokes swell and taper irregularly."],
      ["breakup", "Highlight gaps", 0, 100, 1, "Breaks thin strokes in bright areas."],
      ["wobble", "Line wobble", 0, 100, 1, "Small side-to-side movement along the lines."],
      ["wave", "Wave amount", 0, 100, 1, "Curves the pattern in slow, parallel waves."],
      ["phase", "Line offset", -50, 50, 1, "Shifts the pattern across the image."]
    ],
    tone: [
      ["brightness", "Brightness", -100, 100, 1, "Lightens or darkens the source tones."],
      ["contrast", "Contrast", -80, 100, 1, "Changes separation between lights and darks."],
      ["blackPoint", "Black point", 0, 254, 1, "Source tone that becomes maximum ink."],
      ["whitePoint", "White point", 1, 255, 1, "Source tone that becomes paper."],
      ["gamma", "Midtone ink", 20, 230, 1, "Adjusts ink in the middle tones."]
    ],
    texture: [
      ["noise", "Line noise", 0, 100, 1, "Adds fine irregular variations to the ink."],
      ["grain", "Paper grain", 0, 100, 1, "Adds grain to paper and ink. Off with transparent paper."],
      ["smoothing", "Detail smoothing", 0, 100, 1, "Softens small source details before screening."]
    ]
  };
  const specs = new Map(Object.values(groups).flat().map(item => [item[0], item]));
  const geometryFor = (w, h) => ({ canvasWidth: w, canvasHeight: h, imageWidth: w, imageHeight: h, offsetX: 0, offsetY: 0 });
  const controls = { settings: [], numbers: [], geometry: [], presets: [] };
  let settings = { ...initial };
  let geometry = geometryFor(960, 960);
  let preset = "threads";
  let source, photo, drag;
  let fileName = "studio-sample";
  let loadSequence = 0;
  let view = "halftone";
  let tool = "hand";
  let zoom = 100;
  let fitting = true;
  let pan = { x: 0, y: 0 };
  let drawer = true;
  let pinned = true;
  let space = false;
  let previewTimer;
  let previewJob;
  let previewPending = false;
  let exportJob;
  let originalDirty = true;
  let comparePosition = 50;
  let compareBefore;
  let blendFrame = 0;
  const renderCanvas = document.createElement("canvas");
  const blendScratch = document.createElement("canvas");
  let previewInk;
  let past = [];
  let future = [];
  const locks = { image: true, canvas: true };

  function status(message, error = false) {
    $("statusText").textContent = message;
    $("status").classList.toggle("error", error);
  }
  function fill(input) {
    input.style.setProperty("--fill", 100 * (input.value - input.min) / (input.max - input.min) + "%");
  }
  function buildControls() {
    for (const [group, entries] of Object.entries(groups)) {
      for (const [key, name, min, max, step, help] of entries) {
        const field = document.createElement("div");
        field.className = "control-group";
        field.dataset.control = key;
        const bounds = ' min="' + min + '" max="' + max + '" step="' + step + '"';
        field.innerHTML = '<div class="control-top"><label for="' + key + '">' + name + '</label><input type="number" class="numeric-readout" id="'
          + key + 'Number" data-number="' + key + '" aria-label="' + name + ' value"' + bounds
          + '></div><input class="form-range" type="range" id="' + key + '" data-setting="' + key + '"' + bounds
          + ' aria-describedby="' + key + 'Help"><p class="control-help" id="' + key + 'Help">' + help + '</p>';
        $(group + "Controls").append(field);
      }
    }
    for (const [id, [name]] of Object.entries(presets)) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "preset-card";
      button.dataset.preset = id;
      button.innerHTML = '<span class="preset-swatch swatch-' + id + '" aria-hidden="true"></span><span>' + name + '</span>';
      $("presetList").append(button);
    }
    const handles = {
      nw: [0, 0, "top left"], n: [50, 0, "top"], ne: [100, 0, "top right"],
      w: [0, 50, "left"], e: [100, 50, "right"],
      sw: [0, 100, "bottom left"], s: [50, 100, "bottom"], se: [100, 100, "bottom right"]
    };
    for (const [edge, [x, y, name]] of Object.entries(handles)) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "resize-handle";
      button.dataset.edge = edge;
      button.style.left = x + "%";
      button.style.top = y + "%";
      button.setAttribute("aria-label", "Resize " + name);
      $("bounds").append(button);
    }
    controls.settings = all("[data-setting]");
    controls.numbers = all("[data-number]");
    controls.geometry = all("[data-geometry]");
    controls.presets = all("[data-preset]");
  }
  function mark(button, selected, name = "selected") {
    button.classList.toggle(name, selected);
    button.setAttribute("aria-pressed", String(selected));
  }
  function setTab(name, focus = false) {
    for (const tab of all("[data-settings]")) {
      const active = tab.dataset.settings === name;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      $("page-" + tab.dataset.settings).hidden = !active;
      if (active && focus) tab.focus();
    }
    document.querySelector(".drawer-body").scrollTop = 0;
  }
  function setView(value) {
    view = value;
    $("artboard").dataset.mode = view;
    $("splitPosition").hidden = view !== "split";
    $("compareLine").hidden = view !== "split";
    syncSplit();
    all("[data-view]").forEach(button => mark(button, button.dataset.view === view));
  }
  function setTool(value) {
    tool = value;
    $("stage").dataset.tool = tool;
    all("[data-tool]").forEach(button => mark(button, button.dataset.tool === tool));
    $("stageHint").hidden = tool === "hand" || !source;
    $("stageHint").textContent = tool === "image" ? "Image · drag to move or resize" : "Canvas · drag edges or corners";
    layout();
  }
  function setDrawer(open, restoreFocus = false) {
    drawer = open;
    $("layout").classList.toggle("drawer-visible", open);
    $("settingsDrawer").classList.toggle("show", open);
    $("settingsDrawer").inert = !open;
    $("settingsToggle").classList.toggle("active", open);
    $("settingsToggle").setAttribute("aria-expanded", String(open));
    if (restoreFocus) $("settingsToggle").focus();
  }
  function theme(value, persist = false) {
    document.documentElement.dataset.bsTheme = value;
    const label = value === "dark" ? "Switch to light theme" : "Switch to dark theme";
    $("theme").setAttribute("aria-label", label);
    $("theme").title = label;
    $("theme").querySelector("use").setAttribute("href", value === "dark" ? "#i-sun" : "#i-moon");
    if (persist) {
      try { localStorage.setItem("lineform-theme", value); } catch { /* Storage is optional. */ }
    }
  }
  function syncSettings() {
    for (const field of controls.settings) {
      const value = settings[field.dataset.setting];
      if (field.type === "checkbox") field.checked = value;
      else field.value = value;
      if (field.type === "range") fill(field);
    }
    for (const field of controls.numbers) field.value = settings[field.dataset.number];
    controls.presets.forEach(button => mark(button, button.dataset.preset === preset));
    document.querySelector('[data-control="crossAngle"]').hidden = settings.direction !== "both";
    $("paperColor").disabled = $("grain").disabled = $("grainNumber").disabled = settings.transparent;
    syncSplit();
  }
  function syncSplit() {
    const enabled = settings.blendEnabled;
    const position = enabled ? settings.blendPosition : comparePosition;
    $("artboard").classList.toggle("has-blend", enabled);
    $("artboard").style.setProperty("--split", position + "%");
    $("splitPosition").value = position;
    $("splitPosition").setAttribute("aria-label", enabled ? "Blend transition position" : "Before and after divider position");
    $("blendOptions").hidden = !enabled;
    $("blendHelp").hidden = enabled;
    $("blendWidthValue").textContent = settings.blendWidth + "%";
    const intensity = settings.blendStroke;
    $("blendStrokeValue").textContent = (intensity > 0 ? "+" : "") + intensity + "%";
    $("blendStroke").setAttribute("aria-valuetext", intensity
      ? Math.abs(intensity) + "% " + (intensity > 0 ? "darker" : "lighter") : "Default intensity");
  }
  function editedCanvas() {
    return $(settings.blendEnabled ? "blended" : "preview");
  }
  function updateBlend() {
    if (settings.blendEnabled && source && $("preview").width === $("original").width
      && $("preview").height === $("original").height) {
      engine.compose($("blended"), $("original"), $("preview"), settings, blendScratch, previewInk);
    }
    if ($("previewDialog").open) showFullImage();
  }
  function showFullImage() {
    const image = view === "original" ? $("original") : editedCanvas();
    const canvas = $("fullPreview");
    engine.copy(canvas, image);
    canvas.style.setProperty("--preview-ratio", image.width / image.height);
  }
  function queueBlend() {
    if (blendFrame) return;
    blendFrame = requestAnimationFrame(() => {
      blendFrame = 0;
      updateBlend();
    });
  }
  function syncGeometry() {
    for (const field of controls.geometry) field.value = geometry[field.dataset.geometry];
    mark($("lockImage"), locks.image);
    mark($("lockCanvas"), locks.canvas);
    $("exportSize").textContent = geometry.canvasWidth + " × " + geometry.canvasHeight + " px";
  }
  function snapshot() { return { settings: { ...settings }, geometry: { ...geometry }, preset }; }
  function historyUI() { $("undo").disabled = !past.length; $("redo").disabled = !future.length; }
  function remember(previous) {
    if (JSON.stringify(previous) === JSON.stringify(snapshot())) return;
    past.push(previous);
    if (past.length > 45) past.shift();
    future = [];
    historyUI();
  }
  function edit(change) {
    const previous = snapshot();
    change();
    remember(previous);
  }
  function history(undo) {
    const list = undo ? past : future;
    if (!list.length) return;
    (undo ? future : past).push(snapshot());
    ({ settings, geometry, preset } = list.pop());
    syncSettings();
    geometryChanged();
    historyUI();
  }
  function selectPreset(id) {
    edit(() => {
      const blend = Object.fromEntries(Object.entries(settings).filter(([key]) => key.startsWith("blend")));
      settings = { ...initial, ...presets[id][1], ...blend };
      settings.spacing = clamp(Math.round(settings.spacing * Math.max(geometry.imageWidth, geometry.imageHeight) / 960), 3, 200);
      preset = id;
      syncSettings();
      render();
    });
  }
  function normalize(key, value) {
    if (specs.has(key)) {
      const [, , min, max, step] = specs.get(key);
      return Number.isFinite(Number(value)) ? clamp(Math.round(Number(value) / step) * step, min, max) : initial[key];
    }
    if (key === "seed") return Number.isFinite(Number(value)) ? clamp(Math.round(Number(value)), 1, 999999) : initial.seed;
    if (key === "direction") return ["vertical", "horizontal", "both"].includes(value) ? value : initial.direction;
    if (key === "blendSide") return value === "right" ? value : initial.blendSide;
    if (key === "blendEase") return ["linear", "smooth", "in", "out"].includes(value) ? value : initial.blendEase;
    if (key === "blendStroke") {
      return Number.isFinite(Number(value)) ? clamp(Math.round(Number(value)), -100, 100) : initial[key];
    }
    if (key === "blendPosition" || key === "blendWidth") {
      return Number.isFinite(Number(value)) ? clamp(Math.round(Number(value)), 0, 100) : initial[key];
    }
    if (key.endsWith("Color")) return typeof value === "string" && /^#[a-f0-9]{6}$/i.test(value) ? value : initial[key];
    return typeof value === "boolean" ? value : initial[key];
  }
  function reconcileTone(key) {
    if (settings.blackPoint < settings.whitePoint) return;
    if (key === "blackPoint") settings.whitePoint = settings.blackPoint + 1;
    else settings.blackPoint = settings.whitePoint - 1;
  }
  function setField(field) {
    const key = field.dataset.number || field.dataset.setting;
    if (field.type !== "number" || field.value !== "") {
      settings[key] = normalize(key, field.type === "checkbox" ? field.checked : field.value);
      reconcileTone(key);
    }
    if (key.startsWith("blend")) {
      const oldPosition = $("splitPosition").valueAsNumber;
      if (key === "blendEnabled") {
        if (settings.blendEnabled) {
          if (view === "split") settings.blendPosition = oldPosition;
          setView("split");
        } else {
          comparePosition = oldPosition;
          if (view === "split") setView("halftone");
          else syncSplit();
        }
      } else syncSplit();
      if (field.type === "range") fill(field);
      queueBlend();
    } else {
      syncSettings();
      render();
    }
  }
  function decode(url) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Could not open this image. Try PNG, JPEG, or WebP."));
      image.src = url;
    });
  }
  async function open(url, name, sample = false) {
    const sequence = ++loadSequence;
    if (!sample) status("Opening image…");
    try {
      const image = await decode(url);
      if (sequence !== loadSequence) return;
      const processed = engine.getSource(image);
      const w = image.naturalWidth;
      const h = image.naturalHeight;
      const scale = sample ? 960 / Math.max(w, h) : Math.min(1, maxSide / Math.max(w, h), Math.sqrt(maxPixels / (w * h)));
      const width = Math.max(1, Math.floor(w * scale));
      const height = Math.max(1, Math.floor(h * scale));
      const oldSide = Math.max(geometry.imageWidth, geometry.imageHeight);
      geometry = geometryFor(width, height);
      if (!sample) settings.spacing = clamp(Math.round(settings.spacing * Math.max(width, height) / oldSide), 3, 200);
      source = processed;
      photo = image;
      fileName = name;
      past = [];
      future = [];
      historyUI();
      $("sourceName").textContent = sample ? "Studio sample" : name;
      $("sourceName").title = name;
      $("sourceSize").textContent = w + " × " + h;
      $("artboard").hidden = false;
      $("emptyStage").hidden = true;
      $("showExport").disabled = false;
      $("showPreview").disabled = true;
      syncSettings();
      setView(settings.blendEnabled ? "split" : "halftone");
      setTool("hand");
      fitView();
      geometryChanged();
      status(scale < 1 && !sample ? "Image scaled to the editor’s size limit" : "Ready");
    } catch (error) {
      if (sequence === loadSequence && !sample) status(error.message, true);
    }
  }
  function importImage(file) {
    if (!file) return;
    const url = URL.createObjectURL(file);
    open(url, file.name).finally(() => URL.revokeObjectURL(url));
  }
  function render(updateOriginal = false) {
    originalDirty ||= updateOriginal;
    if (!source) return;
    previewPending = true;
    previewJob?.abort();
    clearTimeout(previewTimer);
    if (exportJob) return;
    if ($("renderActivity").hidden) $("renderProgress").value = 0;
    $("renderActivity").hidden = false;
    previewTimer = setTimeout(renderPreview, 48);
  }
  async function renderPreview() {
    if (previewJob || exportJob || !previewPending) return;
    previewPending = false;
    const job = new AbortController();
    previewJob = job;
    const config = snapshot();
    const { canvasWidth: w, canvasHeight: h } = config.geometry;
    const scale = Math.min(2.5, 1250 / Math.max(w, h), Math.sqrt(1_050_000 / (w * h)));
    const bar = $("renderProgress");
    bar.value = 0;
    try {
      const ink = await engine.draw(renderCanvas, source, config.geometry, config.settings, scale, {
        signal: job.signal, sampleBudget: 56000, progress: value => { bar.value = value * 100; }
      });
      job.signal.throwIfAborted();
      if (originalDirty) engine.drawOriginal($("original"), photo, config.geometry, scale);
      originalDirty = false;
      engine.copy($("preview"), renderCanvas);
      previewInk = ink;
      updateBlend();
      $("showPreview").disabled = false;
      bar.value = 100;
    } catch (error) {
      if (!job.signal.aborted) status("Could not update the preview. Try a smaller canvas.", true);
    } finally {
      previewJob = null;
      if (previewPending && !exportJob) {
        clearTimeout(previewTimer);
        previewTimer = setTimeout(renderPreview, 48);
      } else $("renderActivity").hidden = true;
    }
  }


  function layout() {
    const stage = $("stage");
    if (fitting) {
      const horizontal = stage.clientWidth < 550 ? 64 : 104;
      zoom = clamp(Math.min((stage.clientWidth - horizontal) / geometry.canvasWidth,
        (stage.clientHeight - 50) / geometry.canvasHeight, 2) * 100, 0.5, 400);
    }
    const scale = zoom / 100;
    const width = geometry.canvasWidth * scale;
    const height = geometry.canvasHeight * scale;
    const x = (stage.clientWidth - width) / 2 + pan.x;
    const y = (stage.clientHeight - height) / 2 + pan.y;
    const box = (node, left, top, w, h) => {
      node.style.transform = "translate(" + left + "px," + top + "px)";
      node.style.width = w + "px";
      node.style.height = h + "px";
    };
    box($("artboard"), x, y, width, height);
    const bounds = $("bounds");
    bounds.hidden = !source || tool === "hand";
    if (!bounds.hidden) {
      const image = engine.rects(geometry);
      if (tool === "canvas") box(bounds, x, y, width, height);
      else box(bounds, x + image.x * scale, y + image.y * scale, image.width * scale, image.height * scale);
    }
    const range = $("zoomRange");
    range.value = Math.sqrt(zoom);
    range.setAttribute("aria-valuetext", Number(zoom.toFixed(1)) + "%");
    fill(range);
    if ($("zoomValue").readOnly) $("zoomValue").value = Number(zoom.toFixed(1)) + "%";
  }
  function fitView() {
    fitting = true;
    pan = { x: 0, y: 0 };
    layout();
  }
  function absoluteZoom(value, anchor) {
    const previous = zoom;
    zoom = clamp(value, 0.5, 400);
    fitting = false;
    if (anchor) {
      const k = zoom / previous;
      pan = { x: anchor.x + (pan.x - anchor.x) * k, y: anchor.y + (pan.y - anchor.y) * k };
    }
    layout();
  }
  function geometryChanged() {
    syncGeometry();
    layout();
    render(true);
  }
  function size(width, height, proportional) {
    let w = Math.max(1, width);
    let h = Math.max(1, height);
    if (!proportional) {
      w = Math.min(w, maxSide);
      h = Math.min(h, maxSide);
    }
    const scale = Math.min(1, maxSide / w, maxSide / h, Math.sqrt(maxPixels / (w * h)));
    return [Math.max(1, Math.floor(w * scale + 0.00001)), Math.max(1, Math.floor(h * scale + 0.00001))];
  }
  function dimensionEdit(field) {
    edit(() => {
      const key = field.dataset.geometry;
      const value = Math.round(field.valueAsNumber);
      if (Number.isFinite(value)) {
        if (key === "offsetX" || key === "offsetY") geometry[key] = clamp(value, -maxSide, maxSide);
        else {
          const target = key.startsWith("image") ? "image" : "canvas";
          const wKey = target + "Width";
          const hKey = target + "Height";
          const changed = clamp(value, 1, maxSide);
          const ratio = locks[target] ? changed / geometry[key] : 1;
          const w = key === wKey ? changed : geometry[wKey] * ratio;
          const h = key === hKey ? changed : geometry[hKey] * ratio;
          [geometry[wKey], geometry[hKey]] = size(w, h, locks[target]);
        }
      }
      geometryChanged();
    });
  }
  function resize(start, edge, dx, dy, free, viewport) {
    const wKey = tool + "Width";
    const hKey = tool + "Height";
    const w = start[wKey];
    const h = start[hKey];
    const xAxis = edge.includes("e") ? 1 : edge.includes("w") ? -1 : 0;
    const yAxis = edge.includes("s") ? 1 : edge.includes("n") ? -1 : 0;
    const proportional = xAxis !== 0 && yAxis !== 0 && !free;
    let nextW = w + dx * xAxis;
    let nextH = h + dy * yAxis;
    if (proportional) {
      const factor = clamp(1 + (dx * xAxis * w + dy * yAxis * h) / (w * w + h * h),
        Math.max(1 / w, 1 / h), Math.min(maxSide / w, maxSide / h, Math.sqrt(maxPixels / (w * h))));
      nextW = Math.round(w * factor);
      nextH = Math.round(h * factor);
    } else if (!yAxis) nextW = Math.min(nextW, Math.floor(maxPixels / h));
    else if (!xAxis) nextH = Math.min(nextH, Math.floor(maxPixels / w));

    [nextW, nextH] = size(nextW, nextH, proportional);
    const centerX = (nextW - w) * xAxis / 2;
    const centerY = (nextH - h) * yAxis / 2;
    const sign = tool === "image" ? 1 : -1;
    geometry = { ...start, [wKey]: nextW, [hKey]: nextH,
      offsetX: clamp(Math.round(start.offsetX + sign * centerX), -maxSide, maxSide),
      offsetY: clamp(Math.round(start.offsetY + sign * centerY), -maxSide, maxSide) };
    if (tool === "canvas") pan = { x: viewport.x + centerX * zoom / 100, y: viewport.y + centerY * zoom / 100 };
    geometryChanged();
  }
  function beginDrag(event) {
    if (event.button !== 0 && event.button !== 1) return;
    const handle = event.target.closest(".resize-handle");
    if (event.target.closest("button") && !handle) return;
    if (drawer && !pinned) setDrawer(false);
    if (event.target === $("splitPosition") && !space && event.button !== 1) return;
    if (!source) return;
    const kind = event.button === 1 || space ? "pan" : handle ? "resize"
      : (tool === "image" && event.target.closest("#artboard")) ? "image" : "pan";
    fitting = false;
    drag = { kind, id: event.pointerId, x: event.clientX, y: event.clientY, edge: handle?.dataset.edge, before: snapshot(), viewport: { ...pan } };
    $("stage").setPointerCapture(event.pointerId);
    $("stage").classList.add("dragging");
    if (event.button === 1 || !handle) event.preventDefault();
  }
  function dragMove(event) {
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    const scale = zoom / 100;
    if (drag.kind === "resize") resize(drag.before.geometry, drag.edge, dx / scale, dy / scale, event.shiftKey, drag.viewport);
    else if (drag.kind === "image") {
      geometry.offsetX = clamp(Math.round(drag.before.geometry.offsetX + dx / scale), -maxSide, maxSide);
      geometry.offsetY = clamp(Math.round(drag.before.geometry.offsetY + dy / scale), -maxSide, maxSide);
      geometryChanged();
    } else {
      pan = { x: drag.viewport.x + dx, y: drag.viewport.y + dy };
      layout();
    }
  }
  function dragEnd(event) {
    if (!drag || drag.id !== event.pointerId) return;
    remember(drag.before);
    drag = null;
    $("stage").classList.remove("dragging");
  }
  function fitImage() {
    if (!photo) return;
    edit(() => {
      const factor = Math.min(geometry.canvasWidth / photo.naturalWidth, geometry.canvasHeight / photo.naturalHeight);
      geometry.imageWidth = Math.max(1, Math.round(photo.naturalWidth * factor));
      geometry.imageHeight = Math.max(1, Math.round(photo.naturalHeight * factor));
      geometry.offsetX = geometry.offsetY = 0;
      geometryChanged();
    });
  }
  function fitCanvas() {
    edit(() => {
      geometry.canvasWidth = geometry.imageWidth;
      geometry.canvasHeight = geometry.imageHeight;
      geometry.offsetX = geometry.offsetY = 0;
      fitView();
      geometryChanged();
    });
  }
  function scaleArtwork(longEdge) {
    if (!source || !longEdge) return;
    edit(() => {
      const before = { ...geometry };
      const factor = longEdge / Math.max(before.canvasWidth, before.canvasHeight);
      const largest = Math.max(before.imageWidth, before.imageHeight);
      const scale = Math.min(factor, maxSide / largest, Math.sqrt(maxPixels / (before.imageWidth * before.imageHeight)));
      [geometry.canvasWidth, geometry.canvasHeight] = size(before.canvasWidth * scale, before.canvasHeight * scale, true);
      [geometry.imageWidth, geometry.imageHeight] = size(before.imageWidth * scale, before.imageHeight * scale, true);
      geometry.offsetX = clamp(Math.round(before.offsetX * scale), -maxSide, maxSide);
      geometry.offsetY = clamp(Math.round(before.offsetY * scale), -maxSide, maxSide);
      settings.spacing = clamp(Math.round(settings.spacing * scale), 3, 200);
      syncSettings();
      fitView();
      geometryChanged();
    });
  }
  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 8000);
  }
  function exportControls() {
    const format = $("exportFormat").value;
    const compressed = ["jpg", "webp"].includes(format);
    const quality = $("exportQuality");
    quality.disabled = !compressed;
    $("qualityReadout").value = compressed ? quality.value + "%" : "—";
    $("qualityNote").textContent = format === "svg" ? (settings.blendEnabled
      ? "Editable vector lines with the original photo embedded." : "Editable vector paths. Resize without losing line detail.")
      : format === "jpg" && settings.transparent ? "JPEG fills transparency with white."
      : compressed ? "Higher quality keeps more detail and increases file size." : "PNG saves the result losslessly.";
    fill(quality);
  }

  function canvasBlob(canvas, mime, quality) {
    return new Promise(resolve => canvas.toBlob(resolve, mime, quality));
  }
  function dataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }
  async function exportImage(event) {
    event.preventDefault();
    if (!source || exportJob) return;
    const format = $("exportFormat").value;
    const mime = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", svg: "image/svg+xml" }[format];
    const quality = Number($("exportQuality").value) / 100;
    const name = fileName.replace(/\.[^.]+$/, "") + "-halftone." + format;
    const config = snapshot();
    const image = source;
    const originalPhoto = photo;
    const job = new AbortController();
    exportJob = job;
    previewPending ||= Boolean(previewJob);
    previewJob?.abort();
    clearTimeout(previewTimer);
    $("renderActivity").hidden = true;
    const canvas = document.createElement("canvas");
    const original = document.createElement("canvas");
    const button = $("download");
    const error = $("exportError");
    const bar = $("exportProgress");
    $("exportActivity").hidden = false;
    $("exportRenderLabel").textContent = "Rendering artwork…";
    bar.value = 0;
    const progress = value => { bar.value = value * 89; };
    $("showExport").disabled = true;
    button.disabled = true;
    button.querySelector("span").textContent = "Preparing…";
    error.hidden = true;
    try {
      await new Promise(resolve => setTimeout(resolve, 30));
      job.signal.throwIfAborted();
      let blob;
      const options = { signal: job.signal, progress };
      if (format === "svg") {
        if (config.settings.blendEnabled) {
          $("exportRenderLabel").textContent = "Embedding original…";
          bar.removeAttribute("value");
          const scale = Math.min(1, Math.max(originalPhoto.naturalWidth, originalPhoto.naturalHeight)
            / Math.max(config.geometry.imageWidth, config.geometry.imageHeight));
          engine.drawOriginal(original, originalPhoto, config.geometry, scale);
          const png = await canvasBlob(original, "image/png");
          if (!png) throw new Error("Could not embed the original. Try a smaller canvas.");
          options.originalUrl = await dataUrl(png);
          original.width = original.height = 1;
          job.signal.throwIfAborted();
          $("exportRenderLabel").textContent = "Rendering vector lines…";
        }
        blob = new Blob([await engine.svg(image, config.geometry, config.settings, options)], { type: mime });
      } else {
        const ink = await engine.draw(canvas, image, config.geometry, config.settings, 1, options);
        if (config.settings.blendEnabled) {
          $("exportRenderLabel").textContent = "Blending artwork…";
          await engine.blendExport(canvas, originalPhoto, config.geometry, config.settings, {
            signal: job.signal, progress: value => { bar.value = 80 + value * 16; }
          });
          engine.tintStrokes(canvas, config.settings, ink);
        }
        if (format === "jpg") engine.flatten(canvas);
        $("exportRenderLabel").textContent = "Encoding image…";
        bar.removeAttribute("value");
        blob = await canvasBlob(canvas, mime, quality);
      }
      job.signal.throwIfAborted();
      if (!blob || blob.type !== mime) throw new Error("This format is unavailable in this browser. Try another format.");
      bar.value = 100;
      download(blob, name);
      $("exportDialog").close();
      status("Download started · " + name);
    } catch (problem) {
      if (!job.signal.aborted) {
        error.textContent = problem.message || "Export failed. Try a smaller canvas.";
        error.hidden = false;
      }
    } finally {
      canvas.width = canvas.height = original.width = original.height = 1;
      exportJob = null;
      $("showExport").disabled = !source;
      $("exportActivity").hidden = true;
      button.disabled = false;
      button.querySelector("span").textContent = "Download";
      if (previewPending) render();
    }
  }

  async function importPreset(file) {
    if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      if (json.type !== "lineform-preset" || json.version !== 1 || !json.settings || typeof json.settings !== "object") {
        throw new Error("Choose a Lineform preset JSON file.");
      }
      edit(() => {
        settings = Object.fromEntries(Object.keys(initial).map(key => [key, normalize(key, json.settings[key])]));
        reconcileTone("whitePoint");
        preset = Object.hasOwn(presets, json.preset) ? json.preset : "threads";
        syncSettings();
        render();
      });
      status("Preset imported");
    } catch {
      status("Could not read that Lineform preset file.", true);
    }
  }


  function bindControls() {
    const on = (id, event, callback) => $(id).addEventListener(event, callback);
    for (const id of ["openImage", "openEmpty"]) on(id, "click", () => $("imageInput").click());
    on("imageInput", "change", event => { importImage(event.target.files[0]); event.target.value = ""; });
    on("theme", "click", () => theme(document.documentElement.dataset.bsTheme === "dark" ? "light" : "dark", true));
    on("undo", "click", () => history(true));
    on("redo", "click", () => history(false));
    on("settingsToggle", "click", () => setDrawer(!drawer));
    on("closeSettings", "click", () => setDrawer(false, true));
    on("pinSettings", "click", () => { pinned = !pinned; mark($("pinSettings"), pinned); });
    on("reset", "click", () => selectPreset(preset));
    controls.presets.forEach(button => button.addEventListener("click", () => selectPreset(button.dataset.preset)));
    all("[data-view]").forEach(button => button.addEventListener("click", () => setView(button.dataset.view)));
    all("[data-tool]").forEach(button => button.addEventListener("click", () => setTool(button.dataset.tool)));
    const tabs = all("[data-settings]");
    tabs.forEach(button => button.addEventListener("click", () => setTab(button.dataset.settings)));
    on("settingsTabs", "keydown", event => {
      const offset = { ArrowLeft: -1, ArrowRight: 1 };
      const current = tabs.indexOf(event.target);
      if (current < 0 || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const index = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (current + offset[event.key] + tabs.length) % tabs.length;
      setTab(tabs[index].dataset.settings, true);
    });
    on("splitPosition", "input", event => {
      const value = event.target.valueAsNumber;
      if (settings.blendEnabled) {
        compareBefore ??= snapshot();
        settings.blendPosition = value;
        queueBlend();
      } else comparePosition = value;
      syncSplit();
    });
    on("splitPosition", "change", () => {
      if (compareBefore) remember(compareBefore);
      compareBefore = null;
    });

    for (const field of [...controls.settings, ...controls.numbers]) {
      if (field.type === "range" || field.type === "color") {
        let previous;
        field.addEventListener("input", () => { previous ??= snapshot(); setField(field); });
        field.addEventListener("change", () => {
          if (!previous) edit(() => setField(field));
          else remember(previous);
          previous = null;
        });
      } else field.addEventListener("change", () => edit(() => setField(field)));
    }
    on("shuffle", "click", () => edit(() => {
      settings.seed = 1 + Math.floor(Math.random() * 999999);
      syncSettings();
      render();
    }));
    controls.geometry.forEach(field => field.addEventListener("change", () => dimensionEdit(field)));
    on("lockImage", "click", () => { locks.image = !locks.image; syncGeometry(); });
    on("lockCanvas", "click", () => { locks.canvas = !locks.canvas; syncGeometry(); });
    on("fitImage", "click", fitImage);
    on("fitCanvas", "click", fitCanvas);
    on("scaleArtwork", "change", event => {
      scaleArtwork(Number(event.target.value));
      event.target.value = "";
    });

    on("loadPreset", "click", () => $("presetInput").click());
    on("presetInput", "change", event => { importPreset(event.target.files[0]); event.target.value = ""; });
    on("savePreset", "click", () => {
      download(new Blob([JSON.stringify({ type: "lineform-preset", version: 1, preset, settings }, null, 2)], { type: "application/json" }), "lineform-preset.json");
      status("Preset download started");
    });
    on("showExport", "click", () => {
      if (!source || exportJob) return;
      $("exportError").hidden = true;
      exportControls();
      $("exportDialog").showModal();
    });
    for (const id of ["closeExport", "cancelExport"]) on(id, "click", () => {
      exportJob?.abort();
      $("exportDialog").close();
    });
    on("exportDialog", "cancel", () => exportJob?.abort());
    on("showPreview", "click", () => {
      if (!source) return;
      updateBlend();
      showFullImage();
      $("previewDialog").showModal();
    });
    on("backToEditor", "click", () => $("previewDialog").close());
    on("exportFormat", "change", exportControls);
    on("exportQuality", "input", exportControls);
    on("exportForm", "submit", exportImage);
  }

  function bindStage() {
    const stage = $("stage");
    const range = $("zoomRange");
    const number = $("zoomValue");
    const on = (id, event, callback) => $(id).addEventListener(event, callback);
    const editZoom = () => { number.readOnly = false; number.value = Number(zoom.toFixed(1)); number.select(); };
    range.min = Math.sqrt(0.5);
    range.max = Math.sqrt(400);
    range.step = 0.01;
    range.addEventListener("input", () => absoluteZoom(Number(range.value) ** 2));
    on("fit", "click", fitView);
    on("zoomIn", "click", () => absoluteZoom(zoom * 1.2));
    on("zoomOut", "click", () => absoluteZoom(zoom / 1.2));
    number.addEventListener("dblclick", editZoom);
    number.addEventListener("keydown", event => {
      if (event.key === "Enter" && number.readOnly) editZoom();
      else if (event.key === "Enter") number.blur();
      else if (event.key === "Escape") { number.readOnly = true; layout(); number.blur(); }
    });
    number.addEventListener("blur", () => {
      if (number.readOnly) return;
      const value = Number(number.value.trim().replace("%", "").replace(",", "."));
      number.readOnly = true;
      if (value > 0) absoluteZoom(value);
      else layout();
    });
    new ResizeObserver(layout).observe(stage);
    stage.addEventListener("wheel", event => {
      if (!source) return;
      event.preventDefault();
      const rect = stage.getBoundingClientRect();
      const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 120 : 1;
      absoluteZoom(zoom * Math.exp(-clamp(event.deltaY * units, -180, 180) * 0.0028),
        { x: event.clientX - rect.left - stage.clientWidth / 2, y: event.clientY - rect.top - stage.clientHeight / 2 });
    }, { passive: false });
    stage.addEventListener("pointerdown", beginDrag);
    stage.addEventListener("pointermove", dragMove);
    for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) stage.addEventListener(event, dragEnd);
    on("bounds", "keydown", event => {
      const amount = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      const edge = event.target.dataset.edge;
      if (!edge || !amount[event.key]) return;
      event.preventDefault();
      const [x, y] = amount[event.key];
      const step = event.altKey ? 10 : 1;
      fitting = false;
      edit(() => resize({ ...geometry }, edge, x * step, y * step, event.shiftKey, pan));
    });

    let fileHovers = 0;
    const isFile = event => [...event.dataTransfer.types].includes("Files");
    on("layout", "dragenter", event => {
      if (!isFile(event)) return;
      event.preventDefault();
      fileHovers++;
      $("dropZone").hidden = false;
    });
    on("layout", "dragover", event => {
      if (!isFile(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    });
    on("layout", "dragleave", event => {
      if (!isFile(event)) return;
      fileHovers = Math.max(0, fileHovers - 1);
      $("dropZone").hidden = fileHovers === 0;
    });
    on("layout", "drop", event => {
      if (!isFile(event)) return;
      event.preventDefault();
      fileHovers = 0;
      $("dropZone").hidden = true;
      importImage(event.dataTransfer.files[0]);
    });
    document.addEventListener("paste", event => {
      if (event.target.matches("input, textarea, [contenteditable]")) return;
      const image = [...event.clipboardData.files].find(file => file.type.startsWith("image/"));
      if (image) { event.preventDefault(); importImage(image); }
    });
    document.addEventListener("keydown", event => {
      if ($("exportDialog").open || $("previewDialog").open || event.target.matches("input, select, textarea, [contenteditable]")) return;
      const command = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (command && (key === "z" || key === "y")) {
        event.preventDefault();
        history(key === "z" && !event.shiftKey);
      } else if (key === " " && (event.target === stage || event.target === document.body)) {
        event.preventDefault();
        space = true;
        stage.classList.add("space-pan");
      } else if (key === "0" && !command) fitView();
      else if (key === "escape" && drawer) setDrawer(false, true);
    });
    const releaseSpace = () => { space = false; stage.classList.remove("space-pan"); };
    window.addEventListener("keyup", event => { if (event.key === " ") releaseSpace(); });
    window.addEventListener("blur", releaseSpace);
  }

  buildControls();
  bindControls();
  bindStage();
  setView(view);
  setTool(tool);
  syncSettings();
  syncGeometry();
  $("showExport").disabled = true;
  let storedTheme = "dark";
  try { if (localStorage.getItem("lineform-theme") === "light") storedTheme = "light"; } catch { /* Storage is optional. */ }
  theme(storedTheme);
  if (window.LineformSample) open(window.LineformSample, "studio-sample", true);
})();

