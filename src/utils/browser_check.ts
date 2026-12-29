/** Result of the one-shot check of how this browser returns canvas pixels. */
export type CanvasReadStatus = "ok" | "modified" | "blocked";

/**
 * True only when the browser reports that this document is not a secure
 * context. Web Bluetooth and Web Serial are withheld from insecure pages, so
 * a missing interface there does not mean the browser lacks support.
 *
 * The runtime value is read once per document; a different address requires a
 * new page load. Test DOMs and very old browsers may not expose the property,
 * in which case the existing browser-support explanation remains the default.
 */
export function isInsecureContext(): boolean {
  return typeof window !== "undefined" && window.isSecureContext === false;
}

const CHECK_SIZE = 32;
const CHECK_COLOR = [0, 127, 255, 255] as const;

/**
 * Draw a fixed 32x32 image on a temporary canvas and read it back once.
 *
 * The canvas is never attached to the document and is discarded afterwards.
 * A changed pixel means the browser alters canvas reads (for example an
 * anti-fingerprinting protection). A missing context, an unexpected buffer or
 * a throw means reads are unavailable. Only the read/buffer outcome is kept;
 * no pixels or browser data are stored or sent anywhere.
 */
export function detectCanvasRead(): CanvasReadStatus {
  if (typeof document === "undefined") return "blocked";

  const canvas = document.createElement("canvas");
  canvas.width = CHECK_SIZE;
  canvas.height = CHECK_SIZE;

  try {
    const context = canvas.getContext("2d");
    if (context === null) return "blocked";

    context.fillStyle = `rgba(${CHECK_COLOR[0]}, ${CHECK_COLOR[1]}, ${CHECK_COLOR[2]}, 1)`;
    context.fillRect(0, 0, CHECK_SIZE, CHECK_SIZE);

    const { data } = context.getImageData(0, 0, CHECK_SIZE, CHECK_SIZE);
    if (data.length !== CHECK_SIZE * CHECK_SIZE * 4) return "blocked";

    for (let index = 0; index < data.length; index += 1) {
      if (data[index] !== CHECK_COLOR[index % 4]) return "modified";
    }
    return "ok";
  } catch {
    return "blocked";
  } finally {
    canvas.remove();
  }
}
