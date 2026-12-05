import { useState } from 'react';

export function PanelSizeInput({
  label,
  value,
  quantity = false,
  disabled = false,
  onChange,
}: {
  label: string;
  value: number;
  quantity?: boolean;
  disabled?: boolean;
  onChange: (next: number) => void;
}) {
  const [edit, setEdit] = useState<string | null>(null);
  const max = quantity ? 10000 : 100000;
  const min = quantity ? 1 : 0.01;
  return (
    <input
      aria-label={label}
      className="interior-cutlist-inline-number"
      type="number"
      min={min}
      max={max}
      step={quantity ? 1 : 'any'}
      value={edit ?? value}
      disabled={disabled}
      onBlur={() => setEdit(null)}
      onChange={(event) => {
        const next = event.currentTarget.valueAsNumber;
        setEdit(event.currentTarget.value);
        if (next >= min && next <= max && (!quantity || Number.isInteger(next)))
          onChange(next);
      }}
    />
  );
}
