import type { FrameTextStyle, PublicationFrameLayout } from './publicationFrames';
import { frameStyle } from './publicationFrames';
import type { PrintInk } from './printProduction';

export const frameColorChannels = ['color', 'fill', 'stroke'] as const;
export type FrameColorChannel = (typeof frameColorChannels)[number];

/** Ink selection is an exact RGB selector, not the approximate CMYK preview. */
export function matchingFrameInk(rgb: string, inks: readonly PrintInk[]): PrintInk | undefined {
  if (!/^#[0-9a-f]{6}$/i.test(rgb)) return undefined;
  return inks.find(ink => ink.sourceRgb.toLowerCase() === rgb.toLowerCase());
}

export function frameInkColorPatch(channel: FrameColorChannel, ink: PrintInk): Partial<FrameTextStyle> {
  if (!frameColorChannels.includes(channel) || !/^#[0-9a-f]{6}$/i.test(ink.sourceRgb)) throw new Error('Invalid frame ink selector.');
  return { [channel]: ink.sourceRgb.toLowerCase() };
}

/** Inventory effective frame color properties, including local overrides.
 * Counts are property references, not PDF plates, visible marks or image TAC. */
export function frameColorInventory(layout: PublicationFrameLayout, inks: readonly PrintInk[]) {
  const values = new Map<string, { rgb: string; color: number; fill: number; stroke: number; ink?: PrintInk }>();
  for (const frame of layout.frames) {
    const style = frameStyle(layout, frame);
    for (const channel of frameColorChannels) {
      const rgb = style[channel].toLowerCase();
      const entry = values.get(rgb) ?? { rgb, color: 0, fill: 0, stroke: 0, ink: matchingFrameInk(rgb, inks) };
      entry[channel] += 1;
      values.set(rgb, entry);
    }
  }
  return [...values.values()].sort((a, b) => a.rgb.localeCompare(b.rgb));
}
