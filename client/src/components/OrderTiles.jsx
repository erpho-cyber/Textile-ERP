import { useState } from 'react';

/**
 * Where each order stands, as a row of tiles above a register.
 *
 * A second table above the register read as two copies of one list; tiles
 * keep the per-order figures in view without competing with it. The first
 * few show; the rest are a click away, so a long season does not push the
 * register off the screen.
 */
export function OrderTiles({ title, children, limit = 6 }) {
  const [all, setAll] = useState(false);
  const tiles = [children].flat().filter(Boolean);
  const shown = all ? tiles : tiles.slice(0, limit);

  return (
    <section className="order-tiles-section">
      <div className="order-tiles-head">
        <h2>{title}</h2>
        <span className="order-tiles-count">{tiles.length}</span>
        {tiles.length > limit && (
          <button type="button" className="link-button" onClick={() => setAll((v) => !v)}>
            {all ? 'Show fewer' : `Show all ${tiles.length}`}
          </button>
        )}
      </div>
      <div className="order-tiles">{shown}</div>
    </section>
  );
}

/**
 * One order: its number, what it is, a bar for how far along it is, and the
 * figures. `figures` is [{ label, value, key? }]; `key` marks the one to read.
 */
export function OrderTile({ title, sub, badge, progress, figures, action }) {
  const pct = progress == null ? null : Math.max(0, Math.min(1, progress)) * 100;
  return (
    <div className={`order-tile${pct === 100 ? ' is-done' : ''}`}>
      <div className="order-tile-head">
        <div className="order-tile-name">
          <div className="order-tile-title">{title}</div>
          {sub && <div className="order-tile-sub" title={sub}>{sub}</div>}
        </div>
        {badge && <span className="order-tile-badge">{badge}</span>}
        {action}
      </div>
      {pct != null && (
        <div className="order-tile-meter" role="presentation">
          <span style={{ width: `${pct}%` }} />
        </div>
      )}
      <dl className="order-tile-figs">
        {figures.map((f) => (
          <div key={f.label} className={f.key ? 'is-key' : undefined}>
            <dt>{f.label}</dt>
            <dd>{f.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
