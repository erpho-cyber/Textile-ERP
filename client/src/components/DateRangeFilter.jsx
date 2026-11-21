import { useId, useState } from 'react';
import { TextInput } from './ui.jsx';
import { todayInput } from '../utils/format.js';

/** YYYY-MM-DD arithmetic on the calendar date alone, so no timezone can shift it. */
const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const monthStart = (iso) => `${iso.slice(0, 7)}-01`;

/** The named periods, in the order a period dropdown lists them. */
function presets(today = todayInput()) {
  const thisMonth = monthStart(today);
  const lastMonthEnd = addDays(thisMonth, -1);
  return [
    { key: 'all', label: 'All dates', range: ['', ''] },
    { key: 'today', label: 'Today', range: [today, today] },
    { key: 'yesterday', label: 'Yesterday', range: [addDays(today, -1), addDays(today, -1)] },
    { key: '7', label: 'Last 7 days', range: [addDays(today, -6), today] },
    { key: '30', label: 'Last 30 days', range: [addDays(today, -29), today] },
    { key: 'month', label: 'This month', range: [thisMonth, today] },
    { key: 'lastMonth', label: 'Last month', range: [monthStart(lastMonthEnd), lastMonthEnd] },
  ];
}

/**
 * Inclusive date range for dated registers, as one filter chip: a period
 * dropdown, with the two dates beside it only when the period is custom.
 */
export default function DateRangeFilter({
  filters,
  setFilter,
  fromKey = 'dateFrom',
  toKey = 'dateTo',
  label = 'Date',
  fromLabel = 'Date from',
  toLabel = 'Date to',
}) {
  const id = useId();
  const from = filters[fromKey] ?? '';
  const to = filters[toKey] ?? '';
  const [customOpen, setCustomOpen] = useState(false);

  const list = presets();
  const matched = list.find((p) => p.range[0] === from && p.range[1] === to);
  const mode = customOpen || !matched ? 'custom' : matched.key;

  const pick = (key) => {
    if (key === 'custom') {
      setCustomOpen(true);
      return;
    }
    const p = list.find((x) => x.key === key);
    setCustomOpen(false);
    setFilter(fromKey, p.range[0]);
    setFilter(toKey, p.range[1]);
  };

  return (
    <div className={`field date-range ${mode === 'custom' ? 'is-custom' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <select id={id} value={mode} onChange={(e) => pick(e.target.value)}>
        {list.map((p) => (
          <option key={p.key} value={p.key}>{p.label}</option>
        ))}
        <option value="custom">Custom range</option>
      </select>
      {mode === 'custom' && (
        <span className="date-range-inputs">
          <TextInput type="date" aria-label={fromLabel} value={from} max={to || undefined}
            onChange={(e) => setFilter(fromKey, e.target.value)} />
          <span aria-hidden="true">–</span>
          <TextInput type="date" aria-label={toLabel} value={to} min={from || undefined}
            onChange={(e) => setFilter(toKey, e.target.value)} />
        </span>
      )}
    </div>
  );
}
