import React from 'react';
import { formatTime12hr } from '../../utils/time';
import type { SlotChoice } from '../../utils/bookingSlots';

interface BookingSlotGridProps {
  slots: SlotChoice[];
  selectedTime?: string;
  compact?: boolean;
  t: (key: string, replacements?: Record<string, string | number>) => string;
  onSelectAvailable: (time: string) => void;
}

const BookingSlotGrid: React.FC<BookingSlotGridProps> = ({
  slots,
  selectedTime,
  compact = false,
  t,
  onSelectAvailable,
}) => {
  const columns = compact ? 'grid-cols-2' : 'grid-cols-3';
  return (
    <div className={`grid ${columns} gap-2`}>
      {slots.map((slot) => {
        const disabled = slot.status !== 'available';
        const selected = selectedTime === slot.time;
        let classes = `p-2 rounded-md ${compact ? 'text-[10px]' : 'text-[10px] sm:text-sm'} font-semibold transition `;
        if (slot.status === 'busy') classes += 'bg-amber-100 text-amber-900 cursor-not-allowed';
        else if (slot.status === 'past') classes += 'bg-slate-100 text-slate-400 cursor-not-allowed line-through';
        else if (selected) classes += 'bg-purple-600 text-white';
        else classes += 'bg-slate-100 hover:bg-purple-100';
        return (
          <button
            type="button"
            key={slot.time}
            disabled={disabled}
            onClick={() => onSelectAvailable(slot.time)}
            className={classes}
            title={slot.status === 'busy' ? t('slot busy') : slot.status === 'past' ? t('slot past') : t('slot available')}
          >
            <span className="block">{formatTime12hr(slot.time)}</span>
            <span className="block text-[9px] sm:text-[10px] font-medium">
              {slot.status === 'busy' ? t('slot busy') : slot.status === 'past' ? t('slot past') : t('slot available')}
            </span>
          </button>
        );
      })}
    </div>
  );
};

export default BookingSlotGrid;
