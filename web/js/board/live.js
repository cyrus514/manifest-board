// The live picture of another app's window, drawn into its card. The window itself lies hidden beneath the board and always has one size: the card's own,
// at 100 %. The picture is a part of the card like any other, so it cannot be somewhere else or in another size, whatever moves or zooms. The Mac app
// (app/Neighbours.swift) hands out one picture after the other: the page asks for the next one once it has drawn the last, so none ever wait in a row.
const HEAD = 42; const EDGE = 1; // as in board.css and apps.css
const SHOT_W = 1200; // as wide as Claude can make use of
const EASY_MS = 90; // between two pictures while the board or a card moves: that has to be smooth first

/** How large the window of a card is, in its own points. It has nothing to do with how near the board is. */
export const insideOf = ({ w, h }) => ({ w: Math.max(1, Math.round(w - 2 * EDGE)), h: Math.max(1, Math.round(h - HEAD - 2 * EDGE)) });
/** The card around a window as large as `real`. Not every app gets as small or as large as it is told to: a larger one is shown smaller in a card just as wide, a smaller one gets a smaller card. */
export function cardOf(it, real) {
  const scale = Math.min(1, (it.w - 2 * EDGE) / real.w); const round = (v) => Math.round(v * 100) / 100;
  return { w: round(real.w * scale + 2 * EDGE), h: round(real.h * scale + HEAD + 2 * EDGE), scale };
}
/** Where the picture lies on the screen. */
export const pictureBox = (box, cam, size) => ({ x: size.left + cam.x + (box.x + EDGE) * cam.z, y: size.top + cam.y + (box.y + HEAD + EDGE) * cam.z, w: (box.w - 2 * EDGE) * cam.z, h: (box.h - HEAD - 2 * EDGE) * cam.z });

const rest = (ms) => new Promise((done) => { setTimeout(done, ms); });
/** `busy` tells whether something moves now. */
export function createLive({ busy, get = (url, how) => fetch(url, how) }) {
  const running = new Map(); let place = '';
  async function run(one) {
    let after = 0; let drawnAt = 0; const { canvas } = one;
    while (running.get(one.id) === one) {
      try {
        const got = await get(`${place}/${one.id}?after=${after}`, { signal: one.stop.signal });
        if (got.status !== 200) { if (got.status !== 204) await rest(300); continue; }
        const picture = await createImageBitmap(await got.blob());
        while (busy() && Date.now() - drawnAt < EASY_MS) await rest(15);
        if (running.get(one.id) !== one) { picture.close(); return; }
        after = Number(got.headers.get('x-picture')) || after + 1; drawnAt = Date.now(); const { width, height } = picture; if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; } // its proportions count on the card
        one.pen.transferFromImageBitmap(picture); one.seen?.(width, height);
      } catch { if (running.get(one.id) !== one) return; await rest(300); }
    }
  }
  return {
    /** Where the pictures come from. The Mac app says it with a word nobody else knows, so no drawing on the board can ask for one. */
    from(url) { if (place === url) return; place = url; for (const one of [...running.values()]) { this.stop(one.id); this.start(one.id, one.canvas, one.seen); } },
    start(id, canvas, seen) { if (!place || running.has(id)) return; const one = { id, canvas, seen, pen: canvas.getContext('bitmaprenderer'), stop: new AbortController() }; running.set(id, one); run(one); },
    stop(id) { const one = running.get(id); if (!one) return; running.delete(id); one.stop.abort(); },
    runs: (id) => running.has(id),
    /** What a card shows now, as a small JPEG for whoever works in that app, or null. */
    async shot(id) {
      const one = running.get(id); if (!one || !one.canvas.width) return null; const w = Math.min(SHOT_W, one.canvas.width); const h = Math.round((one.canvas.height * w) / one.canvas.width);
      const sheet = new OffscreenCanvas(w, h); const pen = sheet.getContext('2d'); pen.imageSmoothingQuality = 'high'; pen.drawImage(one.canvas, 0, 0, w, h); const bytes = new Uint8Array(await (await sheet.convertToBlob({ type: 'image/jpeg', quality: 0.7 })).arrayBuffer());
      let text = ''; for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192)); return { data: btoa(text), w, h };
    },
  };
}
