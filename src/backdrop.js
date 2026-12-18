// How bright is what's behind the widget? Used in see-through mode to pick
// dark or white text (like macOS desktop widgets). Takes a small screenshot of
// the widget's display, looks only at the widget's rectangle and keeps one
// number: the median brightness. The picture is never saved or sent anywhere.
// The widget itself is in the picture too, but its letters cover far less
// than half of it, so the median is the backdrop.
const { desktopCapturer, screen } = require('electron');

const SCALE = 0.25; // a quarter-size screenshot is plenty for a brightness

// Resolves with 'light' or 'dark', or null if it can't tell. prev keeps the
// answer steady near the middle (no flicker on mid-grey backdrops).
async function measure(win, prev) {
  const b = win.getBounds();
  const disp = screen.getDisplayMatching(b);
  const size = { width: Math.round(disp.size.width * SCALE), height: Math.round(disp.size.height * SCALE) };
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
  const src = sources.find((s) => s.display_id === String(disp.id)) || (sources.length === 1 ? sources[0] : null);
  if (!src || src.thumbnail.isEmpty()) return null;
  const k = src.thumbnail.getSize().width / disp.size.width;
  const rect = {
    x: Math.max(0, Math.round((b.x - disp.bounds.x) * k)), y: Math.max(0, Math.round((b.y - disp.bounds.y) * k)),
    width: Math.max(1, Math.round(b.width * k)), height: Math.max(1, Math.round(b.height * k)),
  };
  const img = src.thumbnail.crop(rect);
  const px = img.toBitmap(); // BGRA
  const hist = new Uint32Array(256);
  for (let i = 0; i < px.length; i += 4) hist[Math.round(0.0722 * px[i] + 0.7152 * px[i + 1] + 0.2126 * px[i + 2])]++;
  let n = px.length / 8, median = 0; // half the pixels
  while (median < 255 && (n -= hist[median]) > 0) median++;
  const lum = median / 255;
  // Dark text above 60 % brightness, white text below 45 %; in between keep the last answer.
  if (lum > 0.6) return 'light';
  if (lum < 0.45) return 'dark';
  return prev || (lum >= 0.5 ? 'light' : 'dark');
}

module.exports = { measure };
