import { Check, XCircle } from 'lucide-react';
import { cn } from '../../utils/cn';
import { formatDateTime } from '../../utils/formatters';
import { ORDER_STATUS_LABEL, TRACKING_STEPS } from '../../utils/orders';
import type { Order, OrderEvent } from '../../types';

/** Step-by-step tracker: which steps are done, the current one, and when each happened. */
export default function OrderTimeline({ order, events }: { order: Order; events: OrderEvent[] }) {
  const when: Record<string, string> = {};
  for (const e of events) when[e.status] = e.created_at; // latest event per status wins

  if (order.status === 'cancelled') {
    return (
      <div className="flex items-start gap-3 border border-red-500/30 bg-red-500/10 p-4 text-sm">
        <XCircle size={18} className="mt-0.5 shrink-0 text-red-400" />
        <div>
          <p className="font-medium text-red-300">This order was cancelled</p>
          {when.cancelled && <p className="mt-0.5 text-xs text-slate-400">{formatDateTime(when.cancelled)}</p>}
          {order.payment_status === 'refunded' && (
            <p className="mt-1 text-xs text-slate-300">The payment has been refunded.</p>
          )}
        </div>
      </div>
    );
  }

  const currentIndex = TRACKING_STEPS.indexOf(order.status);

  return (
    <ol className="relative">
      {TRACKING_STEPS.map((step, i) => {
        const done = i <= currentIndex;
        const current = i === currentIndex;
        const last = i === TRACKING_STEPS.length - 1;
        return (
          <li key={step} className="relative flex gap-3 pb-4 last:pb-0">
            {!last && (
              <span
                className={cn(
                  'absolute left-[9px] top-5 h-[calc(100%-12px)] w-px',
                  i < currentIndex ? 'bg-green-500/60' : 'bg-slate-700',
                )}
                aria-hidden
              />
            )}
            <span
              className={cn(
                'relative z-10 mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px]',
                done && !current && 'border-green-500 bg-green-500/20 text-green-400',
                current && 'border-signal bg-signal text-ink',
                !done && 'border-slate-600 bg-ink text-slate-500',
              )}
            >
              {done ? <Check size={12} strokeWidth={3} /> : i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className={cn('text-sm', current ? 'font-semibold text-white' : done ? 'text-slate-200' : 'text-slate-500')}>
                {step === 'completed' ? 'Received by customer' : ORDER_STATUS_LABEL[step]}
              </p>
              {done && when[step] && <p className="text-[11px] text-slate-500">{formatDateTime(when[step])}</p>}
              {step === 'shipped' && done && order.courier_name && (
                <p className="mt-0.5 text-xs text-signal">
                  {order.courier_name} · Tracking <span className="font-mono">{order.tracking_number}</span>
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
