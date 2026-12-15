import { rasterWorkspaceCopy } from '../i18n/rasterWorkspace';
import { printAdvice } from '../model/rasterOutput';

interface Props {
  locale: string;
  width: number;
  target: number;
  placement: { width: number; height: number; ppi: number };
  frame?: boolean;
}

export function RasterPrintSize({ locale, width, target, placement, frame }: Props) {
  const c = rasterWorkspaceCopy(locale);
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2, useGrouping: false });
  const advice = printAdvice(width, placement.ppi, target);
  // A non-uniformly stretched DTP placement can be limited by its vertical axis.
  const maxWidth = frame ? placement.width * placement.ppi / target : advice.maxWidthMm;
  return <div className="raster-print-size" data-low={advice.low} aria-live="polite">
    <strong>{frame ? c.frame : c.sheet}</strong>
    <p>{number.format(placement.width)} × {number.format(placement.height)} mm · {number.format(placement.ppi)} ppi</p>
    {advice.low && <p>{c.low} ({target} ppi)</p>}
    <p>{c.max} ({target} ppi) · {number.format(maxWidth)} mm</p>
    {advice.low && <p>{c.need} · {advice.requiredPixels} px</p>}
  </div>;
}
