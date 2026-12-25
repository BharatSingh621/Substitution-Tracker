interface BalanceValueProps {
  value: number;
  size?: 'sm' | 'lg';
  showLabel?: boolean;
}

export function BalanceValue({ value, size = 'sm', showLabel = false }: BalanceValueProps) {
  const formatted = value > 0 ? `+${value}` : String(value);
  const colorClass =
    value > 0
      ? 'text-[#dc2626]'
      : value < 0
      ? 'text-[#15803d]'
      : 'text-slate-600';

  const description =
    value > 0
      ? 'more leave than substitutions'
      : value < 0
      ? 'more substitutions than leave'
      : 'balanced';

  const sizeClass = size === 'lg' ? 'text-2xl font-semibold' : 'text-sm font-semibold';

  return (
    <span className="inline-flex items-baseline gap-2">
      <span
        className={`font-mono tabular-nums ${sizeClass} ${colorClass}`}
        aria-label={`${formatted}, ${description}`}
      >
        {formatted}
      </span>
      {showLabel && (
        <span className="text-xs font-normal text-slate-500 whitespace-nowrap">
          {value > 0 ? 'Leave exceeds' : value < 0 ? 'Surplus cover' : 'Equal'}
        </span>
      )}
    </span>
  );
}
