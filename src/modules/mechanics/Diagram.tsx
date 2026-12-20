import { stresses, harmonicMotion } from './finiteElements';
import { useState } from 'react';
import { axes, fmt, peak, type Result } from './model';
import type { Copy } from './copy';

type BeamResult = Extract<Result, { kind: 'beam' }>;
type TrussResult = Extract<Result, { kind: 'truss' }>;
const blue = '#19599a',
  red = '#b34724',
  ink = '#253447';

function Arrow({ x, y, dx, dy }: { x: number; y: number; dx: number; dy: number }) {
  if (!dx && !dy) return null;
  return (
    <g transform={`translate(${x} ${y}) rotate(${(Math.atan2(dy, dx) * 180) / Math.PI})`}>
      <path d="M-26 0H0" stroke={red} strokeWidth="2" />
      <path d="M0 0L-8 -4V4Z" fill={red} />
    </g>
  );
}

export function BeamDiagram({
  result: r,
  t,
  onSection,
}: {
  result: BeamResult;
  t: Copy;
  onSection?: (x: number, right: boolean, depth?: number) => void;
}) {
  const { length, supports, hinges, forces, loads } = r.beam;
  const x = (s: number) => 38 + (524 * s) / length;
  const [depth, setDepth] = useState(0);
  const [ratio, setRatio] = useState(0.5);
  const [pick, setPick] = useState('');
  const knots = [
    ...new Set([
      0,
      length,
      ...hinges,
      ...forces.map((f) => f.x),
      ...supports.map((f) => f.x),
      ...loads.flatMap((l) => [l.a, l.b]),
      ...axes.map((k) => peak(r, k).x),
      ...(r.fem ? [r.fem.deflection.x, r.fem.normal.x, r.fem.shear.x] : []),
      ...(r.fem?.dynamics ? [r.fem.dynamics.peak.x] : []),
    ]),
  ].sort((a, b) => a - b);
  const chosen = pick !== '' && knots.includes(Number(pick));
  const pos = chosen ? Number(pick) : length * ratio;
  const [cycle, setCycle] = useState(0);
  const dynamics = r.fem?.dynamics;
  const harmonic = dynamics?.responseAt(pos);
  const hz = dynamics?.excitation.hz ?? 0;
  const motion = harmonic && harmonicMotion(harmonic.amplitude, harmonic.phase, hz, hz ? cycle : 0);
  const q = Math.max(...loads.flatMap((l) => [Math.abs(l.qa), Math.abs(l.qb)])) || 1;
  return (
    <>
      <svg viewBox="0 0 600 442" role="img" aria-label={t.diagram} fontSize="16" fill={ink}>
        <rect width="600" height="442" fill="white" />
        <path d="M38 61H562" stroke={ink} strokeWidth="5" />
        {loads.map((l, i) => (
          <path
            key={i}
            d={`M${x(l.a)} 61v${(35 * l.qa) / q}L${x(l.b)} ${61 + (35 * l.qb) / q}V61Z`}
            stroke={red}
            fill={red}
            fillOpacity=".14"
          />
        ))}
        {forces.map((f, i) => (
          <g key={i}>
            <Arrow x={x(f.x)} y={61 + Math.sign(f.fy) * 5} dx={0} dy={-f.fy} />
            <Arrow x={x(f.x) - Math.sign(f.fx) * 5} y={61} dx={f.fx} dy={0} />
            {forces.length === 1 && f.m === 0 && (f.fx !== 0 || f.fy !== 0) && (
              <text x={Math.max(92, Math.min(x(f.x), 508))} y="19" textAnchor="middle" fill={red}>
                {fmt(Math.hypot(f.fx, f.fy))} kN
              </text>
            )}
            {f.m !== 0 && (
              <text x={x(f.x)} y="20" textAnchor="middle" fill={red} fontSize="22">
                {f.m > 0 ? '↺' : '↻'}
              </text>
            )}
          </g>
        ))}
        {supports.map((s, i) => (
          <g key={i} transform={`translate(${x(s.x)} 63)`} stroke={ink} strokeWidth="2">
            {s.type === 'fixed' ? (
              <path d="M0 -21V19M-6 -15L0 -21M-6 -5L0 -11M-6 5L0 -1M-6 15L0 9" />
            ) : (
              <path d="M0 0L-10 15H10Z" fill="white" />
            )}
            {s.type === 'roller' && <path d="M-11 20H11" />}
            <text y="39" stroke="none" textAnchor="middle">
              R{i + 1}
            </text>
          </g>
        ))}
        {hinges.map((s) => (
          <circle key={s} cx={x(s)} cy="61" r="5" stroke={ink} strokeWidth="2" fill="white" />
        ))}
        {axes.map((k, i) => {
          const p = peak(r, k),
            scale = 34 / (Math.abs(p[k]) || 1);
          const points = r.samples.map((s) => x(s.x) + ',' + s[k] * scale).join(' ');
          return (
            <g key={k} transform={`translate(0 ${165 + 103 * i})`}>
              <text x="38" y="-40" fontWeight="bold">
                {k.toUpperCase()} [{k === 'm' ? 'kN·m' : 'kN'}]
              </text>
              <text x="562" y="-40" textAnchor="end">
                {fmt(p[k])} @ {fmt(p.x)} m
              </text>
              <path d="M38 0H562" stroke="#8595a8" />
              <polygon points={'38,0 ' + points + ' 562,0'} fill={blue} fillOpacity=".12" />
              <polyline points={points} fill="none" stroke={blue} strokeWidth="2" />
              <circle cx={x(p.x)} cy={p[k] * scale} r="3" fill={blue} />
            </g>
          );
        })}
        <path d={`M${x(pos)} 109V410`} stroke={red} strokeDasharray="4 4" />
        <text x="38" y="431">
          0
        </text>
        <text x="562" y="431" textAnchor="end">
          {fmt(length)} m
        </text>
      </svg>
      <div className="discipline-workspace__grid">
        <label>
          {t.section} · x = {fmt(pos)} m
          <input
            type="range"
            min="0"
            max="1"
            step="0.001"
            value={pos / length}
            onChange={(e) => {
              setPick('');
              setRatio(Number(e.target.value));
            }}
          />
        </label>
        <label>
          x [m]
          <select value={chosen ? pick : ''} onChange={(e) => setPick(e.target.value)}>
            <option value="">—</option>
            {knots.map((s) => (
              <option key={s} value={s}>
                {fmt(s)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {harmonic && motion && (
        <div className="discipline-workspace__annotation">
          <strong>
            {t.amplitude} · x = {fmt(pos)} m
          </strong>
          <span>
            A = {fmt(harmonic.amplitude)} mm · φ = {fmt(harmonic.phase)}°
          </span>
          {hz > 0 && (
            <>
              <label>
                t = {fmt(cycle / hz)} s · T = {fmt(1 / hz)} s
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.001"
                  value={cycle}
                  onChange={(e) => setCycle(Number(e.target.value))}
                />
              </label>
              <span>
                u(t) = {fmt(motion.displacement)} mm · v(t) = {fmt(motion.velocity)} m/s · a(t) ={' '}
                {fmt(motion.acceleration)} m/s²
              </span>
            </>
          )}
        </div>
      )}
      <div className="discipline-table-wrap">
        <table className="discipline-table">
          <thead>
            <tr>
              <th>x [m]</th>
              <th>N [kN]</th>
              <th>V [kN]</th>
              <th>M [kN·m]</th>
              {r.fem && (
                <>
                  <th>uy [mm]</th>
                  <th>σ ↑ [MPa]</th>
                  <th>σ ↓ [MPa]</th>
                  <th>τ [MPa]</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {[false, true].map((right) => {
              if ((pos === 0 && !right) || (pos === length && right)) return null;
              const s = r.at(pos, right);
              const stress = r.fem && stresses(r.fem.section, s);
              return (
                <tr key={String(right)}>
                  <th>{right ? t.right : t.left}</th>
                  {axes.map((k) => (
                    <td key={k}>{fmt(s[k])}</td>
                  ))}
                  {stress && r.fem && (
                    <>
                      <td>{fmt(r.fem.atX(pos))}</td>
                      <td>{fmt(stress.top)}</td>
                      <td>{fmt(stress.bottom)}</td>
                      <td>{fmt(stress.shear)}</td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {r.fem && onSection && (
        <details>
          <summary>{t.inspect}</summary>
          <div className="discipline-workspace__grid">
            <label>
              {t.depth} · 2z/h = {fmt(depth)} · z = {fmt((depth * r.fem.section.heightMM) / 2)} mm
              <input
                type="range"
                min="-1"
                max="1"
                step="0.01"
                value={depth}
                onChange={(e) => setDepth(Number(e.target.value))}
              />
            </label>
          </div>
          <p className="discipline-workspace__hint">{t.snapshotHint}</p>
          {[false, true].map((right) => {
            if ((pos === 0 && !right) || (pos === length && right)) return null;
            const side = right ? t.right : t.left;
            return (
              <div key={side} className="mechanics-actions">
                <button type="button" onClick={() => onSection(pos, right)}>
                  {t.profile} · {side}
                </button>
                <button type="button" onClick={() => onSection(pos, right, depth)}>
                  {t.plane} · {side}
                </button>
              </div>
            );
          })}
        </details>
      )}
    </>
  );
}

export function TrussDiagram({ result: r, t }: { result: TrussResult; t: Copy }) {
  const xs = r.nodes.map((n) => n.x),
    ys = r.nodes.map((n) => n.y);
  const width = Math.max(...xs) - Math.min(...xs),
    height = Math.max(...ys) - Math.min(...ys);
  const scale = Math.min(490 / width, 230 / height);
  const x = (i: number) => 300 + scale * (xs[i] - Math.min(...xs) - width / 2);
  const y = (i: number) => 155 - scale * (ys[i] - Math.min(...ys) - height / 2);
  return (
    <svg viewBox="0 0 600 330" role="img" aria-label={t.axial} fill={ink} fontSize="17">
      <rect width="600" height="330" fill="white" />
      {r.bars.map(({ from, to }, i) => {
        const a = from - 1,
          b = to - 1,
          f = r.axial[i];
        return (
          <g key={i}>
            <path
              d={`M${x(a)} ${y(a)}L${x(b)} ${y(b)}`}
              strokeWidth="4"
              stroke={f > 0 ? blue : f < 0 ? red : ink}
              strokeDasharray={f < 0 ? '9 4' : undefined}
            />
            <text
              x={(x(a) + x(b)) / 2}
              y={(y(a) + y(b)) / 2 - 8}
              textAnchor="middle"
              stroke="white"
              strokeWidth="4"
              paintOrder="stroke"
            >
              N{i + 1}
            </text>
          </g>
        );
      })}
      {r.nodes.map((n, i) => (
        <g key={i}>
          <circle cx={x(i)} cy={y(i)} r="11" stroke={ink} fill={n.type === 'free' ? 'white' : ink} />
          <text
            x={x(i)}
            y={y(i) + 5}
            textAnchor="middle"
            fill={n.type === 'free' ? ink : 'white'}
            fontSize="14"
          >
            {i + 1}
          </text>
          <Arrow
            x={x(i) - (12 * n.fx) / (Math.hypot(n.fx, n.fy) || 1)}
            y={y(i) + (12 * n.fy) / (Math.hypot(n.fx, n.fy) || 1)}
            dx={n.fx}
            dy={-n.fy}
          />
        </g>
      ))}
      <text x="48" y="317" fill={blue}>
        ━ {t.tension}
      </text>
      <text x="310" y="317" fill={red}>
        ┄ {t.compression}
      </text>
    </svg>
  );
}
