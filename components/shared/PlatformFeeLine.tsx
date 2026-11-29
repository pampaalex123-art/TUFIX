import React from 'react';
import { formatCurrency } from '../../constants';
import { shouldShowLaunchPromo, standardPlatformFee } from '../../utils/platformFee';

type Translate = (key: string) => string;

interface PlatformFeeLineProps {
  subtotal: number;
  platformFee: number;
  currency: string;
  t: Translate;
  /** Longer “totally free for now” line under the badge. */
  showNote?: boolean;
  labelClassName?: string;
  amountClassName?: string;
}

/**
 * Platform-fee row.
 * Waived launch invoices show the original 10% with a strikethrough next to 0
 * and a promo badge. Historical invoices with a real fee render that fee.
 */
const PlatformFeeLine: React.FC<PlatformFeeLineProps> = ({
  subtotal,
  platformFee,
  currency,
  t,
  showNote = false,
  labelClassName = 'text-black',
  amountClassName = 'text-black',
}) => {
  const showPromo = shouldShowLaunchPromo(platformFee, subtotal);

  return (
    <div className="flex justify-between items-start gap-3">
      <span className={labelClassName}>{t('platform fee')}</span>
      <div className="text-right">
        {showPromo ? (
          <WaivedFeeAmount
            currency={currency}
            standardFee={standardPlatformFee(subtotal)}
            t={t}
            showNote={showNote}
            align="right"
          />
        ) : (
          <span className={amountClassName}>{formatCurrency(platformFee, currency)}</span>
        )}
      </div>
    </div>
  );
};

export const WaivedFeeAmount: React.FC<{
  currency: string;
  standardFee: number;
  t: Translate;
  showNote?: boolean;
  align?: 'left' | 'right';
}> = ({ currency, standardFee, t, showNote = false, align = 'right' }) => (
  <div className={align === 'right' ? 'text-right' : 'text-left'}>
    <div
      className={`inline-flex items-center gap-2 ${align === 'right' ? 'justify-end' : 'justify-start'}`}
      aria-label={`${t('launch promo badge')}: ${formatCurrency(0, currency)}`}
    >
      <span className="line-through text-slate-400">{formatCurrency(standardFee, currency)}</span>
      <span className="font-semibold text-emerald-600">{formatCurrency(0, currency)}</span>
    </div>
    <div className={`mt-1 ${align === 'right' ? '' : ''}`}>
      <span className="inline-flex items-center rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
        {t('launch promo badge')}
      </span>
    </div>
    {showNote && (
      <p className="mt-1 text-xs text-emerald-700">{t('launch promo note')}</p>
    )}
  </div>
);

/** Compact fee cell for tables and tight rows. Historical non-zero fees pass through. */
export const PlatformFeeInline: React.FC<{
  subtotal: number;
  platformFee: number;
  currency: string;
  t: Translate;
}> = ({ subtotal, platformFee, currency, t }) => {
  if (!shouldShowLaunchPromo(platformFee, subtotal)) {
    return <span>{formatCurrency(platformFee, currency)}</span>;
  }
  return (
    <span className="inline-flex items-center gap-1.5 flex-wrap justify-end">
      <span className="line-through text-slate-400">{formatCurrency(standardPlatformFee(subtotal), currency)}</span>
      <span className="font-semibold text-emerald-700">{formatCurrency(0, currency)}</span>
      <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
        {t('launch promo badge')}
      </span>
    </span>
  );
};

export default PlatformFeeLine;
