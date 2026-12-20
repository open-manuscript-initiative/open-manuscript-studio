import { fmt } from './model';
import type { StrengthData } from './strength';
import type { Copy } from './copy';

const blue = '#19599a',
  red = '#a63922',
  ink = '#253447',
  gray = '#788b9f';

function Profile({ data }: { data: Extract<StrengthData, { model: 'profile' }> }) {
  const { parts, y, z, angle } = data.section;
  const { gy_MPaPerMm: gy, gz_MPaPerMm: gz, sigma0_MPa: mean } = data.values;
  const left = Math.min(...parts.map((p) => p.y)),
    top = Math.min(...parts.map((p) => p.z));
  const width = Math.max(...parts.map((p) => p.y + p.b)) - left,
    height = Math.max(...parts.map((p) => p.z + p.h)) - top;
  const scale = Math.min(410 / width, 226 / height);
  const x = (u: number) => 300 + scale * (u - left - width / 2),
    v = (w: number) => 143 + scale * (w - top - height / 2);
  const slope = Math.hypot(gy, gz);
  const arm = Math.min(87, v(z) - 18, 251 - v(z), x(y) - 18, 582 - x(y));
  // Clip the neutral line to each solid rectangle. No line for constant stress.
  return (
    <>
      {parts.map((p, i) => {
        const points: number[][] = [];
        if (slope) {
          for (const u of [p.y, p.y + p.b]) {
            if (!gz) continue;
            const w = z - (mean + gy * (u - y)) / gz;
            if (w >= p.z && w <= p.z + p.h) points.push([x(u), v(w)]);
          }
          for (const w of [p.z, p.z + p.h]) {
            if (!gy) continue;
            const u = y - (mean + gz * (w - z)) / gy;
            if (u >= p.y && u <= p.y + p.b) points.push([x(u), v(w)]);
          }
        }
        return (
          <g key={i}>
            <rect
              x={x(p.y)}
              y={v(p.z)}
              width={scale * p.b}
              height={scale * p.h}
              fill="#e1edf7"
              stroke={blue}
              strokeWidth="1.5"
            />
            <polyline
              points={points.map((a) => a.join(',')).join(' ')}
              stroke={red}
              strokeWidth="3"
              fill="none"
            />
          </g>
        );
      })}
      <g transform={'translate(' + x(y) + ' ' + v(z) + ')'}>
        {angle !== undefined && (
          <g transform={'rotate(' + angle + ')'}>
            <path d={`M${-arm} 0H${arm} M0 ${-arm}V${arm}`} stroke={ink} strokeDasharray="5 3" />
            <text x={arm + 3} y="5">
              1
            </text>
            <text x="5" y={arm + 6}>
              2
            </text>
          </g>
        )}
        <circle r="4" fill={ink} />
      </g>
      <text x="18" y="25">
        y →
      </text>
      <text x="18" y="48">
        z ↓
      </text>
      {slope > 0 && data.min.sigma <= 0 && data.max.sigma >= 0 && (
        <text x="18" y="279" fill={red}>
          σ = 0
        </text>
      )}
      <text x="580" y="279" textAnchor="end">
        A = {fmt(data.section.A)} mm²
      </text>
    </>
  );
}

function Plot({ d, t }: { d: StrengthData; t: Copy }) {
  if (d.model === 'profile') return <Profile data={d} />;
  if (d.model === 'plane') {
    const a = d.values,
      c = a.center_MPa,
      r = a.tauMaxPlane_MPa;
    const scale = r ? 103 / r : 1;
    const X = (s: number) => 300 + (s - c) * scale,
      Y = (s: number) => 143 - s * scale;
    return (
      <>
        <path d="M40 143H560 M300 21V263" stroke={gray} />
        <text x="560" y="131" textAnchor="end">
          σ [MPa]
        </text>
        <text x="308" y="22">
          τ [MPa]
        </text>
        {r > 0 && <circle cx="300" cy="143" r="103" stroke={blue} strokeWidth="2.5" fill="none" />}
        <path d={'M' + X(d.sx) + ' ' + Y(d.tau) + 'L300 143'} stroke={blue} strokeDasharray="5 3" />
        <path d={'M300 143L' + X(a.sigmaN_MPa) + ' ' + Y(a.tauNT_MPa)} stroke={red} strokeWidth="2" />
        <circle cx={X(d.sx)} cy={Y(d.tau)} r="5" fill={blue} />
        <circle cx={X(a.sigmaN_MPa)} cy={Y(a.tauNT_MPa)} r="4" fill={red} />
        <text x="185" textAnchor="end" y="165">
          σ₂ = {fmt(a.sigma2_MPa)}
        </text>
        <text x="415" y="165">
          σ₁ = {fmt(a.sigma1_MPa)}
        </text>
        <text x="24" y="280" fill={blue}>
          (σx, τxz)
        </text>
        <text x="300" textAnchor="middle" y="280">
          C = {fmt(c)}
        </text>
        <text x="576" textAnchor="end" y="280" fill={red}>
          (σn, τnt)
        </text>
      </>
    );
  }
  if (d.model === 'shaft') {
    const ratio = d.d / d.D,
      h = 90 * Math.sign(d.values.tauOuter_MPa);
    return (
      <>
        <circle cx="141" cy="137" r="99" stroke={blue} fill="#dbeaf8" strokeWidth="2" />
        <circle cx="141" cy="137" r={99 * ratio} stroke={blue} fill="white" />
        <path d="M141 137h99 M317 137H552 M317 34V237" stroke={gray} />
        <path
          d={'M' + (317 + ratio * 210) + ' ' + (137 - ratio * h) + 'L527 ' + (137 - h)}
          strokeWidth="4"
          stroke={red}
        />
        <text x="324" y="28">
          τ [MPa]
        </text>
        <text x="540" y="159">
          r
        </text>
        <text x="141" y="276" textAnchor="middle">
          D = {fmt(d.D)} mm
        </text>
        <text x="430" y="276" textAnchor="middle">
          τ(D/2) = {fmt(d.values.tauOuter_MPa)} MPa
        </text>
      </>
    );
  }
  if (d.model === 'thermal') {
    const shift = 56 * Math.sign(d.values.deltaFree_mm);
    return (
      <>
        <text x="50" y="44">
          {t.free} · ΔL = {fmt(d.values.deltaFree_mm)} mm
        </text>
        <rect x="53" y="65" width={405 + shift} height="39" fill="#dbeaf8" stroke={blue} />
        <path d="M53 54V117 M53 193V256 M458 193V256" stroke={ink} strokeWidth="6" />
        <path d="M458 54V117" stroke={gray} strokeDasharray="4 4" />
        <text x="50" y="178">
          {t.restrained} · N = {fmt(d.values.NFixed_kN)} kN
        </text>
        <rect x="56" y="204" width="399" height="39" fill="#fbe4da" stroke={red} />
      </>
    );
  }
  const a = d.values,
    h = (105 * a.core_mm) / d.h,
    x = (158 * a.sigmaBottom_MPa) / d.fy;
  return (
    <>
      <rect x="93" y={140 - h} width="414" height={2 * h} fill="#dbeaf8" />
      <path d="M93 140H507 M300 35V245 M142 35V245 M458 35V245" stroke={gray} strokeDasharray="5 4" />
      <path
        d={'M' + (300 - x) + ' 35V' + (140 - h) + 'L' + (300 + x) + ' ' + (140 + h) + 'V245'}
        fill="none"
        stroke={red}
        strokeWidth="3"
      />
      <text x="142" y="25" textAnchor="middle">
        −fy
      </text>
      <text x="458" y="25" textAnchor="middle">
        +fy
      </text>
      <text x="300" y="279" textAnchor="middle">
        {t.core} = {fmt(a.core_mm)} mm
      </text>
    </>
  );
}
export function StrengthDiagram({ data, t }: { data: StrengthData; t: Copy }) {
  return (
    <svg viewBox="0 0 600 300" role="img" aria-label={t[data.model]} fontSize="16" fill={ink}>
      <rect width="600" height="300" fill="white" />
      <Plot d={data} t={t} />
    </svg>
  );
}
