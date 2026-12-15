/** Read one pixel from the isolated SVG image, never the editor overlay or the screen. */
export function sampleArtwork(image: HTMLImageElement, x: number, y: number): string | undefined {
  if (!image.complete || !image.naturalWidth || !image.naturalHeight) return;
  const rect = image.getBoundingClientRect();
  if (x < rect.left || y < rect.top || x >= rect.right || y >= rect.bottom) return;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d');
  if (!context) return;
  const scale = window.devicePixelRatio || 1;
  try {
    context.drawImage(image, -Math.floor((x - rect.left) * scale), -Math.floor((y - rect.top) * scale),
      rect.width * scale, rect.height * scale);
    const pixel = context.getImageData(0, 0, 1, 1).data;
    if (pixel[3]) return '#' + Array.from(pixel.subarray(0, 3), n => n.toString(16).padStart(2, '0')).join('');
  } catch {
    // A browser may forbid canvas reads for an imported image.
    return;
  }
}
