import type { VectorGradientStop } from '../services/vectorDefinitions';

export function hexColor(value: string): string {
  if (/^#[0-9a-f]{6}$/i.test(value)) return value;
  if (typeof document === 'undefined') return '#000000';
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return '#000000';
  context.fillStyle = value;
  const normalized = context.fillStyle;
  if (/^#[0-9a-f]{6}$/i.test(normalized)) return normalized;
  const channels = /^rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/i.exec(normalized);
  return channels ? '#' + channels.slice(1, 4).map(channel => Number(channel).toString(16).padStart(2, '0')).join('') : '#000000';
}

// Resolve named colours and inline alpha in the same browser as the SVG.
export function interpolatedStop(stops: VectorGradientStop[], offset: number): VectorGradientStop {
  const end = stops.findIndex(stop => stop.offset > offset);
  if (end < 0 || end === 0) return { ...stops[end === 0 ? 0 : stops.length - 1]!, offset };
  const a = stops[end - 1]!, b = stops[end]!, t = (offset - a.offset) / (b.offset - a.offset);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d');
  if (!context) return { ...a, offset };
  function rgba(stop: VectorGradientStop) {
    context!.clearRect(0, 0, 1, 1);
    context!.fillStyle = stop.color;
    context!.fillRect(0, 0, 1, 1);
    return context!.getImageData(0, 0, 1, 1).data;
  }
  const left = rgba(a), right = rgba(b);
  const color = '#' + [0, 1, 2].map(i =>
    Math.round(left[i]! * (1 - t) + right[i]! * t).toString(16).padStart(2, '0')).join('');
  return { color, offset, opacity: (left[3]! * a.opacity * (1 - t) + right[3]! * b.opacity * t) / 255 };
}
