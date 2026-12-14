"use strict";

const cardSaveImage = document.getElementById("card-save-image");
const exportStatus = document.getElementById("export-status");
const exportStatusText = document.getElementById("export-status-text");
const retryExport = document.getElementById("retry-export");
let exportVersion = 0;
let exportTimer;
let exportRunning = false;
const exportFontsReady = Promise.all([...document.fonts].map(font => font.load()))
  .then(() => { fitLastTitleText(); fitCardPlayerNames(); fitTournamentHeadings(); return null; })
  .catch(error => error);
let exportFontCSS;
let exportFontType;

function scheduleCardExport() {
  exportVersion += 1;
  cardSaveImage.hidden = true;
  cardSaveImage.removeAttribute("src");
  exportStatus.hidden = card.hidden;
  exportStatusText.textContent = "Preparing image…";
  retryExport.hidden = true;
  clearTimeout(exportTimer);
  exportTimer = setTimeout(renderCardExport, 150);
}

async function waitForCardImage(image) {
  const portrait = portraitPlayers.get(image);
  if (portrait) await portrait.ready;
  if (image.getAttribute("src") && !image.hidden) await image.decode();
}

function drawCoverImage(context, image, [x, y, width, height]) {
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
  const sourceWidth = width / scale;
  const sourceHeight = height / scale;
  context.drawImage(image, (image.naturalWidth - sourceWidth) / 2, (image.naturalHeight - sourceHeight) / 2,
    sourceWidth, sourceHeight, x, y, width, height);
}

function measureInstagramScoreText(scoreboard, origin) {
  const range = document.createRange();
  const fields = scoreboard.querySelectorAll(
    ".result-score-rank, .result-score-name > span, .result-score-sets > span, .result-score-sets sup"
  );
  return [...fields].flatMap(field => {
    const textNodes = [...field.childNodes].filter(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
    if (!textNodes.length) return [];
    const style = getComputedStyle(field);
    const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const fill = style.color;
    const stroke = style.getPropertyValue("-webkit-text-stroke-color");
    const strokeWidth = parseFloat(style.getPropertyValue("-webkit-text-stroke-width"));
    field.style.visibility = "hidden";
    return textNodes.map(node => {
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      return { text: node.textContent, x: rect.left - origin.left, y: rect.top - origin.top, font, fill, stroke, strokeWidth };
    });
  });
}

async function exportInstagramResult(copy, options) {
  const { width, height, pixelRatio } = options;
  const origin = copy.getBoundingClientRect();
  const bounds = node => {
    const rect = node.getBoundingClientRect();
    return [rect.left - origin.left, rect.top - origin.top, rect.width, rect.height];
  };
  const portraitFrame = copy.querySelector(".result-winner-portrait");
  const portrait = portraitFrame.querySelector("img");
  const banner = copy.querySelector("#non-tour-round-art");
  const bannerImage = banner.querySelector("img");
  const scoreboardLayout = copy.querySelector(".result-scoreboard");
  const scoreboard = copy.querySelector("#result-score-art");
  const flags = [...copy.querySelectorAll(".result-score-flag")];
  const background = new Image();
  background.src = getComputedStyle(copy).backgroundImage.match(/^url\("(.*)"\)$/)[1];
  await Promise.all([background, bannerImage, scoreboard, ...flags, portrait].filter(Boolean).map(image => image.decode()));

  const frameBounds = bounds(portraitFrame);
  const portraitBounds = portrait && bounds(portrait);
  const bannerBounds = bounds(banner);
  const bannerImageBounds = bounds(bannerImage);
  const scoreboardBounds = bounds(scoreboard);
  const scoreboardScale = scoreboardLayout.getBoundingClientRect().width / scoreboardLayout.offsetWidth;
  const scoreboardText = measureInstagramScoreText(scoreboardLayout, origin);
  const flagBounds = flags.map(bounds);
  const { backgroundColor, borderTopColor, borderTopWidth } = getComputedStyle(portraitFrame);
  const border = parseFloat(borderTopWidth);
  const [x, y, frameWidth, frameHeight] = frameBounds;

  // WebKit can skip images embedded in the SVG snapshot. Keep the text snapshot and draw the artwork directly.
  copy.style.background = "transparent";
  portraitFrame.style.backgroundColor = "transparent";
  portraitFrame.style.borderColor = "transparent";
  copy.querySelectorAll("img").forEach(image => image.remove());
  const canvas = await htmlToImage.toCanvas(copy, options);
  const context = canvas.getContext("2d");
  context.scale(pixelRatio, pixelRatio);
  context.globalCompositeOperation = "destination-over";
  // Composite each SVG flag as one bitmap so its paths keep their original stacking order.
  const flagCanvas = document.createElement("canvas");
  const flagContext = flagCanvas.getContext("2d");
  flags.forEach((flag, index) => {
    const box = flagBounds[index];
    flagCanvas.width = Math.ceil(box[2] * pixelRatio);
    flagCanvas.height = Math.ceil(box[3] * pixelRatio);
    drawCoverImage(flagContext, flag, [0, 0, flagCanvas.width, flagCanvas.height]);
    context.drawImage(flagCanvas, ...box);
  });
  context.drawImage(scoreboard, ...scoreboardBounds);
  context.save();
  context.beginPath();
  context.rect(...bannerBounds);
  context.clip();
  context.drawImage(bannerImage, ...bannerImageBounds);
  context.restore();
  if (portrait) drawCoverImage(context, portrait, portraitBounds);
  context.fillStyle = backgroundColor;
  context.fillRect(x + border, y + border, frameWidth - 2 * border, frameHeight - 2 * border);
  context.fillStyle = borderTopColor;
  context.fillRect(...frameBounds);
  drawCoverImage(context, background, [0, 0, width, height]);

  // WebKit can drop CSS text strokes inside the SVG snapshot.
  context.globalCompositeOperation = "source-over";
  context.scale(scoreboardScale, scoreboardScale);
  for (const { text, x, y, font, fill, stroke, strokeWidth } of scoreboardText) {
    context.font = font;
    const left = x / scoreboardScale;
    const baseline = y / scoreboardScale + context.measureText(text).fontBoundingBoxAscent;
    context.strokeStyle = stroke;
    context.lineWidth = strokeWidth;
    context.strokeText(text, left, baseline);
    context.fillStyle = fill;
    context.fillText(text, left, baseline);
  }
  return canvas.toDataURL("image/png");
}

async function renderCardExport() {
  if (card.hidden || exportRunning) return;
  exportRunning = true;
  const version = exportVersion;
  let copy;
  try {
    if (await exportFontsReady) {
      exportStatusText.textContent = "A card font could not be loaded. Reload the page to prepare the image.";
      retryExport.hidden = true;
      return;
    }
    await document.fonts.ready;
    await Promise.all([...card.querySelectorAll("img")]
      .filter(image => image !== cardSaveImage && image.getAttribute("src") && image.getClientRects().length)
      .map(waitForCardImage));
    const width = cardDesign.offsetWidth;
    const height = cardDesign.offsetHeight;
    const type = card.dataset.type;
    copy = card.cloneNode(true);
    copy.removeAttribute("id");
    copy.classList.add("card-export-copy");
    copy.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;height:${height}px;box-shadow:none;margin:0;--card-scale:1;`;
    copy.style.backgroundImage = card.style.backgroundImage;
    copy.querySelectorAll("#card-save-image, .suggestions, .sr-only, .draw-photo-button, .draw-select-player, .multiple-photo-button").forEach(node => node.remove());
    copy.querySelectorAll("[contenteditable]").forEach(node => node.removeAttribute("contenteditable"));
    copy.querySelectorAll("img").forEach(image => {
      if (image.closest("[hidden]") || !image.getAttribute("src")) image.remove();
    });
    const originalInputs = [...card.querySelectorAll("input")];
    copy.querySelectorAll("input").forEach((input, index) => {
      const source = originalInputs[index];
      const text = document.createElement("span");
      const style = getComputedStyle(source);
      for (const property of style) text.style.setProperty(property, style.getPropertyValue(property));
      text.style.display = "flex";
      text.style.alignItems = "center";
      text.style.textDecoration = "none";
      text.textContent = source.value || "\u2014";
      input.replaceWith(text);
    });
    document.body.append(copy);
    if (!exportFontCSS || exportFontType !== type) {
      exportFontCSS = (await htmlToImage.getFontEmbedCSS(copy))
        .replace(/font-display:\s*swap/g, "font-display: block");
      exportFontType = type;
    }
    const options = {
      width, height, canvasWidth: width, canvasHeight: height, pixelRatio: 2,
      fontEmbedCSS: exportFontCSS,
      style: { position: "relative", inset: "0 auto auto 0", insetInline: "0 auto", insetBlock: "0 auto" }
    };
    const png = type === "instagram-result"
      ? await exportInstagramResult(copy, options)
      : await htmlToImage.toPng(copy, options);
    if (version === exportVersion) {
      cardSaveImage.src = png;
      await cardSaveImage.decode();
      if (version === exportVersion) {
        cardSaveImage.hidden = false;
        exportStatusText.textContent = "Image ready to save.";
      }
    }
  } catch (error) {
    if (version === exportVersion) {
      console.error("Could not prepare the complete card image", error);
      cardSaveImage.hidden = true;
      cardSaveImage.removeAttribute("src");
      exportStatusText.textContent = "The image could not be prepared. Your edits are still here.";
      retryExport.hidden = false;
    }
  } finally {
    if (copy) copy.remove();
    exportRunning = false;
    if (version !== exportVersion) exportTimer = setTimeout(renderCardExport, 150);
  }
}

new MutationObserver(changes => {
  if (changes.some(change => change.target !== cardSaveImage &&
      !change.target.parentElement?.closest("#card-save-image, .suggestions") &&
      !change.attributeName?.startsWith("aria-"))) scheduleCardExport();
}).observe(card, { subtree: true, childList: true, characterData: true, attributes: true });
card.addEventListener("input", event => {
  if (event.target === tourTitleNumber) scheduleCardExport();
});
retryExport.addEventListener("click", scheduleCardExport);
scheduleCardExport();
