import { defaultAnalysis, fmt, type Analysis, type Study, type Result } from './model';
import type { Copy } from './copy';

type Structural = Extract<Result, { kind: 'beam' | 'truss' }>;
export function AnalysisEditor({ study, change, t }: { study: Study; change: (s: Study) => void; t: Copy }) {
  if (study.kind !== 'beam' && study.kind !== 'truss') return null;
  const settings = study.analysis ?? defaultAnalysis;
  function edit(patch: Partial<Analysis>) {
    change({ ...study, analysis: { ...settings, ...patch } });
  }
  function field(key: Exclude<keyof Analysis, 'method'>, label: string) {
    return (
      <label>
        {label}
        <input maxLength={32} value={settings[key]} onChange={(event) => edit({ [key]: event.target.value })} />
      </label>
    );
  }
  return (
    <section className="discipline-workspace__section">
      <label>
        {t.analysis}
        <select
          aria-label={t.analysis}
          value={settings.method}
          onChange={(e) => edit({ method: e.target.value as Analysis['method'] })}
        >
          <option value="static">{t.static}</option>
          <option value="elastic">{t.elastic}</option>
          {study.kind === 'beam' && <option value="dynamic">{t.dynamic}</option>}
        </select>
      </label>
      {settings.method !== 'static' && (
        <>
          <p className="discipline-workspace__hint">{t.dimensions}</p>
          <div className="mechanics-row">
            {field('e', 'E [GPa]')}
            {field('width', 'b [mm]')}
            {field('height', 'h [mm]')}
            {study.kind === 'beam' && field('divisions', 'L / Δx')}
          </div>
          {study.kind === 'beam' && <small>{t.meshHint}</small>}
          {settings.method === 'dynamic' && (
            <>
              <p className="discipline-workspace__hint">{t.dynamicHelp}</p>
              <div className="mechanics-row">
                {field('density', 'ρ [kg/m³]')}
                {field('frequency', 'f [Hz]')}
                {field('damping', 'ζ [%]')}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

export function ElasticPlot({ result: r, t }: { result: Structural; t: Copy }) {
  if (!r.fem) return null;
  if (r.kind === 'truss') {
    const dx = r.nodes.map((p) => p.x),
      dy = r.nodes.map((p) => p.y);
    const xmin = Math.min(...dx),
      ymin = Math.min(...dy);
    const w = Math.max(...dx) - xmin,
      h = Math.max(...dy) - ymin;
    const scale = Math.min(450 / w, 190 / h);
    const u = r.fem.displacements;
    const peak = Math.max(...u.map((p) => Math.hypot(p.ux, p.uy)));
    const factor = peak ? 32 / peak : 0;
    const xy = (i: number, shift: boolean) =>
      [
        300 + scale * (dx[i] - xmin - w / 2) + (shift ? factor * u[i].ux : 0),
        155 - scale * (dy[i] - ymin - h / 2) - (shift ? factor * u[i].uy : 0),
      ].join(',');
    return (
      <svg viewBox="0 0 600 300" role="img" aria-label={t.deformed} fill="#253447">
        <rect width="600" height="300" fill="white" />
        <text x="20" y="21" fontSize="16">
          {t.deformed} · {t.amplification} ×{fmt((factor * 1000) / scale)}
        </text>
        {[false, true].map((shift) => (
          <g
            key={String(shift)}
            stroke={shift ? '#19599a' : '#8794a2'}
            strokeWidth={shift ? 3 : 2}
            strokeDasharray={shift ? undefined : '6 4'}
          >
            {r.bars.map(({ from, to }, i) => (
              <path key={i} d={'M' + xy(from - 1, shift) + 'L' + xy(to - 1, shift)} />
            ))}
          </g>
        ))}
      </svg>
    );
  }
  const { curve, dynamics, displacements, stress } = r.fem;
  const plots: { name: string; values: number[]; color: string; stations?: { x: number }[] }[] = [
    { name: 'uy [mm]', values: curve.map((p) => p.uy), color: '#19599a' },
    { name: 'σ ↑ [MPa]', values: stress.map((p) => p.top), stations: stress, color: '#8c3452' },
    { name: 'σ ↓ [MPa]', values: stress.map((p) => p.bottom), stations: stress, color: '#8c3452' },
    { name: 'τ [MPa]', values: stress.map((p) => p.shear), stations: stress, color: '#5a4789' },
  ];
  if (dynamics) {
    plots.push({
      name: t.amplitude + ' [mm]',
      values: dynamics.response.map((p) => p.amplitude),
      color: '#a24722',
    });
    dynamics.modes.forEach((mode, i) =>
      plots.push({
        name: t.mode + ' ' + (i + 1) + ' · ' + fmt(mode.hz) + ' Hz',
        values: mode.values,
        color: '#13715d',
      }),
    );
  }
  const height = 128 * plots.length + 38;
  const x = (v: number) => 30 + (540 * v) / r.beam.length;
  return (
    <svg viewBox={'0 0 600 ' + height} role="img" aria-label={t.deformed} fontSize="17" fill="#253447">
      <rect width="600" height={height} fill="white" />
      {plots.map(({ name, values, color, stations = curve }, i) => {
        const peak = values.reduce((a, b) => (Math.abs(a) >= Math.abs(b) ? a : b));
        const points = values.map((v, j) => x(stations[j].x) + ',' + (-40 * v) / (Math.abs(peak) || 1)).join(' ');
        return (
          <g key={name} transform={'translate(0 ' + (128 * i + 78) + ')'}>
            <text x="30" y="-56">
              {name}
            </text>
            <text x="570" y="-56" textAnchor="end">
              {fmt(peak)}
            </text>
            <path d="M30 0H570" stroke="#8595a8" />
            {displacements.map((p) => (
              <path key={p.x} d={'M' + x(p.x) + ' -4v8'} stroke="#8595a8" />
            ))}
            <polyline points={points} strokeWidth="2.5" stroke={color} fill="none" />
          </g>
        );
      })}
      <text x="30" y={height - 10}>
        0
      </text>
      <text x="570" textAnchor="end" y={height - 10}>
        {fmt(r.beam.length)} m
      </text>
    </svg>
  );
}

export function NodalResults({ result: r, t }: { result: Structural; t: Copy }) {
  if (!r.fem) return null;
  const beam = r.kind === 'beam' ? r.fem : undefined;
  const truss = r.kind === 'truss' ? r.fem : undefined;
  return (
    <details>
      <summary>{t.values}</summary>
      <div className="discipline-table-wrap">
        <table className="discipline-table">
          <thead>
            <tr>
              <th>{beam ? 'x [m]' : '#'}</th>
              <th>ux [mm]</th>
              <th>uy [mm]</th>
              {beam && (
                <>
                  <th>θ⁻ [rad]</th>
                  <th>θ⁺ [rad]</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {r.fem.displacements.map((p, i) => (
              <tr key={i}>
                <th>{beam ? fmt(beam.displacements[i].x) : i + 1}</th>
                <td>{fmt(p.ux)}</td>
                <td>{fmt(p.uy)}</td>
                {beam && (
                  <>
                    <td>{fmt(beam.displacements[i].left)}</td>
                    <td>{fmt(beam.displacements[i].right)}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {truss && (
          <table className="discipline-table">
            <thead>
              <tr>
                <th>#</th>
                <th>σ [MPa]</th>
                <th>ε</th>
              </tr>
            </thead>
            <tbody>
              {truss.stress.map((s, i) => (
                <tr key={i}>
                  <th>{i + 1}</th>
                  <td>{fmt(s)}</td>
                  <td>{fmt(truss.strains[i])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </details>
  );
}
