import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { RefreshCw, Search, Package, X, MapPin, CreditCard, Truck, Phone, User, History, Store } from 'lucide-react';
import toast from 'react-hot-toast';
import api, { apiError } from '../../services/api';
import Spinner from '../ui/Spinner';
import Button from '../ui/Button';
import OrderTimeline from './OrderTimeline';
import { cn } from '../../utils/cn';
import { formatDateTime, formatPrice } from '../../utils/formatters';
import {
  NEXT_SHIPMENT_STEP,
  ORDER_STATUS_LABEL,
  RECEIVABLE,
  STEP_ACTION,
  formatAddress,
  orderStatusTone,
} from '../../utils/orders';
import type { Order, OrderStatus } from '../../types';

type Role = 'customer' | 'supplier' | 'admin';

const FILTERS: { key: string; label: string; statuses: OrderStatus[] | null }[] = [
  { key: 'all', label: 'All', statuses: null },
  { key: 'payment', label: 'Awaiting payment', statuses: ['pending_payment'] },
  { key: 'toship', label: 'To ship', statuses: ['paid', 'preparing', 'packed'] },
  { key: 'transit', label: 'In transit', statuses: ['shipped', 'out_for_delivery'] },
  { key: 'done', label: 'Delivered', statuses: ['delivered', 'completed'] },
  { key: 'cancelled', label: 'Cancelled', statuses: ['cancelled'] },
];

const COPY: Record<Role, { title: string; subtitle: string; empty: string }> = {
  customer: {
    title: 'My Orders',
    subtitle: 'Pay for your selected options and track every order until it reaches you',
    empty: 'You have no orders yet. Choose an option on one of your requests to place an order.',
  },
  supplier: {
    title: 'My Orders',
    subtitle: 'Orders for your quotes — update the shipment step by step',
    empty: 'No orders yet. When a customer selects your quote it appears here.',
  },
  admin: {
    title: 'Orders',
    subtitle: 'Every order from checkout to delivery',
    empty: 'No orders yet.',
  },
};

export function OrderStatusBadge({ status, label }: { status: string; label?: string }) {
  return (
    <span className={cn('inline-block whitespace-nowrap border px-2 py-0.5 text-[11px] font-medium', orderStatusTone(status))}>
      {label || ORDER_STATUS_LABEL[status] || status}
    </span>
  );
}

export default function OrdersView({ role }: { role: Role }) {
  const base = `/api/${role}/orders`;
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get('order') ? Number(searchParams.get('order')) : null;
  const select = (id: number | null) => {
    const next = new URLSearchParams(searchParams);
    if (id) next.set('order', String(id));
    else next.delete('order');
    setSearchParams(next, { replace: true });
  };

  const load = useCallback(
    () => api.get(base)
      .then((res) => setOrders(res.data.orders))
      .catch(() => toast.error('Failed to load orders'))
      .finally(() => setLoading(false)),
    [base],
  );
  useEffect(() => { load(); }, [load]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const f of FILTERS) c[f.key] = f.statuses ? orders.filter((o) => f.statuses!.includes(o.status)).length : orders.length;
    return c;
  }, [orders]);

  const q = search.trim().toLowerCase();
  const active = FILTERS.find((f) => f.key === filter)!;
  const visible = orders.filter((o) =>
    (!active.statuses || active.statuses.includes(o.status)) &&
    (!q || [o.order_number, o.ticket_number, o.part_name, o.car_make, o.car_model, o.customer_name, o.supplier_name, o.ship_city]
      .some((v) => v && String(v).toLowerCase().includes(q))),
  );

  const copy = COPY[role];

  return (
    <div className="flex flex-col gap-6 lg:flex-row">
      <div className="min-w-0 flex-1">
        <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="text-2xl font-bold text-white">{copy.title}</h1>
            <p className="mt-0.5 text-sm text-slate-400">{copy.subtitle}</p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => { setLoading(true); load(); }}>
            <RefreshCw size={15} /> Refresh
          </Button>
        </div>

        <div className="mb-4 flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              className={cn(
                'rounded-lg px-3 py-1.5 text-xs font-medium transition-all',
                filter === f.key ? 'bg-gold text-navy' : 'border border-navy-border bg-navy-card text-slate-400 hover:text-white',
              )}
            >
              {f.label} <span className="opacity-70">({counts[f.key] ?? 0})</span>
            </button>
          ))}
        </div>

        {role !== 'customer' && (
          <div className="relative mb-4">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by order, ticket, part, city…"
              className="input-base pl-9"
            />
          </div>
        )}

        {loading ? (
          <Spinner className="mt-16" />
        ) : visible.length === 0 ? (
          <div className="py-20 text-center text-slate-500">
            <Package size={40} className="mx-auto mb-3 opacity-30" />
            <p>{orders.length === 0 ? copy.empty : 'No orders match this filter.'}</p>
          </div>
        ) : (
          <div className="space-y-3">
            {visible.map((o, i) => (
              <motion.button
                key={o.id}
                type="button"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.03 }}
                onClick={() => select(o.id)}
                className={cn(
                  'w-full rounded-xl border bg-navy-card p-5 text-left transition-colors',
                  selectedId === o.id ? 'border-gold' : 'border-navy-border hover:border-slate-500',
                )}
              >
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex flex-wrap items-center gap-2.5">
                      <span className="font-mono text-sm font-bold text-gold">{o.order_number}</span>
                      <OrderStatusBadge status={o.status} label={o.status_label} />
                    </div>
                    <p className="font-semibold text-white">
                      {o.car_year} {o.car_make} {o.car_model}
                      <span className="font-normal text-slate-400"> — {o.part_name}</span>
                    </p>
                    {role === 'admin' && (
                      <p className="mt-0.5 text-xs text-slate-500">
                        {o.customer_name || 'Customer'} → {o.supplier_name || 'Supplier'}
                      </p>
                    )}
                    {role === 'supplier' && o.ship_city && (
                      <p className="mt-0.5 text-xs text-slate-500">Deliver to {o.ship_city}, {o.ship_district}</p>
                    )}
                  </div>
                  <div className="flex flex-shrink-0 flex-col items-start gap-1 text-xs text-slate-400 sm:items-end">
                    {role === 'supplier'
                      ? o.supplier_price != null && <span className="font-semibold text-gold">{formatPrice(Number(o.supplier_price))}</span>
                      : o.amount != null && <span className="font-semibold text-gold">{formatPrice(Number(o.amount))}</span>}
                    <span className="text-slate-500">{formatDateTime(o.created_at)}</span>
                  </div>
                </div>
              </motion.button>
            ))}
          </div>
        )}
      </div>

      {selectedId && (
        <div className="flex-shrink-0 lg:w-96 xl:w-[440px]">
          <div className="sticky top-24 max-h-[calc(100vh-7rem)] overflow-y-auto rounded-2xl border border-navy-border bg-navy-card">
            <OrderDetail key={selectedId} role={role} orderId={selectedId} onClose={() => select(null)} onChanged={load} />
          </div>
        </div>
      )}
    </div>
  );
}

function Section({ icon: Icon, title, children }: { icon: typeof MapPin; title: string; children: React.ReactNode }) {
  return (
    <div className="border-b border-navy-border p-5 last:border-b-0">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
        <Icon size={15} className="text-slate-500" /> {title}
      </h3>
      {children}
    </div>
  );
}

function KV({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1 text-sm">
      <span className="text-slate-400">{k}</span>
      <span className="text-right text-slate-200">{v}</span>
    </div>
  );
}

function OrderDetail({ role, orderId, onClose, onChanged }: { role: Role; orderId: number; onClose: () => void; onChanged: () => void }) {
  const navigate = useNavigate();
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [courier, setCourier] = useState('');
  const [tracking, setTracking] = useState('');
  const [note, setNote] = useState('');
  const [confirm, setConfirm] = useState<'received' | 'cancel' | null>(null);

  const load = useCallback(
    () => api.get(`/api/${role}/orders/${orderId}`)
      .then((res) => setOrder(res.data))
      .catch(() => toast.error('Failed to load order'))
      .finally(() => setLoading(false)),
    [role, orderId],
  );
  useEffect(() => { load(); }, [load]);

  const changeStatus = async (status: OrderStatus) => {
    setBusy(true);
    try {
      if (role === 'customer') {
        await api.post(`/api/customer/orders/${orderId}/received`);
        toast.success('Thanks! Your order is complete.');
      } else {
        await api.post(`/api/${role}/orders/${orderId}/status`, {
          status,
          ...(status === 'shipped' ? { courier_name: courier, tracking_number: tracking } : {}),
          ...(note.trim() ? { note } : {}),
        });
        toast.success(`Order updated: ${ORDER_STATUS_LABEL[status]}`);
      }
      setNote('');
      setConfirm(null);
      await load();
      onChanged();
    } catch (err) {
      toast.error(apiError(err, 'Could not update the order'));
    } finally {
      setBusy(false);
    }
  };

  if (loading && !order) return <Spinner className="my-16" />;
  if (!order) return null;

  const next = NEXT_SHIPMENT_STEP[order.status];
  const canShip = role !== 'customer' && next;
  const address = formatAddress(order);
  const events = order.events || [];

  return (
    <div>
      <div className="flex items-start justify-between border-b border-navy-border p-5">
        <div>
          <p className="font-mono text-sm font-bold text-gold">{order.order_number}</p>
          <p className="mt-1 font-semibold text-white">{order.part_name}</p>
          <p className="text-xs text-slate-400">
            {order.car_year} {order.car_make} {order.car_model} · Ticket {order.ticket_number} · Option {order.option_number}
          </p>
          <div className="mt-2"><OrderStatusBadge status={order.status} label={order.status_label} /></div>
        </div>
        <button onClick={onClose} className="text-slate-400 hover:text-white" aria-label="Close">
          <X size={18} />
        </button>
      </div>

      {/* ── Actions ── */}
      {role === 'customer' && order.status === 'pending_payment' && (
        <div className="border-b border-navy-border bg-amber-500/5 p-5">
          <p className="mb-3 text-sm text-slate-300">Your order is reserved. Complete the payment to send it to the supplier.</p>
          <Button className="w-full" arrow onClick={() => navigate(`/dashboard/customer/checkout/${order.ticket_id}`)}>
            Pay {order.amount != null ? formatPrice(Number(order.amount)) : 'now'}
          </Button>
        </div>
      )}

      {role === 'customer' && RECEIVABLE.includes(order.status) && (
        <div className="border-b border-navy-border bg-green-500/5 p-5">
          {confirm === 'received' ? (
            <>
              <p className="mb-3 text-sm text-slate-300">Confirm that you have received your part in good condition?</p>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => setConfirm(null)} disabled={busy}>Not yet</Button>
                <Button size="sm" className="flex-1" loading={busy} onClick={() => changeStatus('completed')}>Yes, I received it</Button>
              </div>
            </>
          ) : (
            <Button className="w-full" onClick={() => setConfirm('received')}>I received my part</Button>
          )}
        </div>
      )}

      {role === 'supplier' && order.status === 'pending_payment' && (
        <div className="border-b border-navy-border bg-amber-500/5 p-5 text-sm text-slate-300">
          The customer selected your quote and is completing payment. The delivery address and shipping steps unlock once it’s paid.
        </div>
      )}

      {canShip && (
        <div className="border-b border-navy-border bg-signal/5 p-5">
          <p className="label mb-3 text-[10px] text-steel">Next step</p>
          {next === 'shipped' && (
            <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="field-label">Courier</label>
                <input value={courier} onChange={(e) => setCourier(e.target.value)} className="input-base" placeholder="e.g. Domex, Pronto, SL Post" maxLength={100} />
              </div>
              <div>
                <label className="field-label">Tracking number</label>
                <input value={tracking} onChange={(e) => setTracking(e.target.value)} className="input-base font-mono" placeholder="e.g. DX12345678" maxLength={100} />
              </div>
            </div>
          )}
          <input value={note} onChange={(e) => setNote(e.target.value)} className="input-base mb-3" placeholder="Note for the timeline (optional)" maxLength={500} />
          <Button
            className="w-full"
            loading={busy}
            disabled={next === 'shipped' && (!courier.trim() || !tracking.trim())}
            onClick={() => changeStatus(next!)}
          >
            {STEP_ACTION[next!]}
          </Button>
        </div>
      )}

      {/* ── Tracking ── */}
      <Section icon={Truck} title="Tracking">
        <OrderTimeline order={order} events={events} />
        {order.delivery_days && !['delivered', 'completed', 'cancelled'].includes(order.status) && (
          <p className="mt-3 text-xs text-slate-500">Estimated delivery: within {order.delivery_days} day{order.delivery_days === 1 ? '' : 's'} of payment</p>
        )}
      </Section>

      {/* ── Shipping ── */}
      <Section icon={MapPin} title="Delivery address">
        {address.length ? (
          <div className="space-y-1 text-sm">
            <p className="flex items-center gap-2 font-medium text-white"><User size={13} className="text-slate-500" /> {order.ship_name}</p>
            {order.ship_phone && <p className="flex items-center gap-2 text-slate-300"><Phone size={13} className="text-slate-500" /> {order.ship_phone}</p>}
            <div className="pl-5 text-slate-300">{address.map((l) => <p key={l}>{l}</p>)}</div>
            {order.ship_notes && <p className="mt-2 border-l-2 border-signal/50 pl-3 text-xs text-slate-400">{order.ship_notes}</p>}
          </div>
        ) : (
          <p className="text-sm text-slate-500">Shown once the customer has paid.</p>
        )}
      </Section>

      {/* ── Payment ── */}
      <Section icon={CreditCard} title={role === 'supplier' ? 'Your quote' : 'Payment'}>
        {role === 'supplier' ? (
          <KV k="Your price" v={order.supplier_price != null ? formatPrice(Number(order.supplier_price)) : '—'} />
        ) : (
          <>
            <KV k="Amount" v={<span className="font-semibold text-gold">{formatPrice(Number(order.amount))}</span>} />
            <KV k="Status" v={<OrderStatusBadge status={order.payment_status === 'paid' ? 'paid' : order.payment_status === 'refunded' ? 'refunded' : 'pending_payment'} label={order.payment_status === 'paid' ? 'Paid' : order.payment_status === 'refunded' ? 'Refunded' : 'Unpaid'} />} />
            {order.card_last4 && <KV k="Card" v={`${order.card_brand} •••• ${order.card_last4}`} />}
            {order.payment_ref && <KV k="Reference" v={<span className="font-mono text-xs">{order.payment_ref}</span>} />}
            {order.paid_at && <KV k="Paid" v={formatDateTime(order.paid_at)} />}
            {role === 'admin' && order.supplier_price != null && (
              <KV k="Supplier price" v={formatPrice(Number(order.supplier_price))} />
            )}
          </>
        )}
      </Section>

      {role === 'admin' && (
        <Section icon={Store} title="Parties">
          <KV k="Customer" v={<>{order.customer_name}<br /><span className="text-xs text-slate-500">{order.customer_email}</span></>} />
          <KV k="Supplier" v={<>{order.supplier_name || '—'}<br /><span className="text-xs text-slate-500">{order.supplier_email}</span></>} />
        </Section>
      )}

      {/* ── Activity ── */}
      <Section icon={History} title="Activity">
        {events.length === 0 ? (
          <p className="text-sm text-slate-500">No activity yet.</p>
        ) : (
          <ul className="space-y-3">
            {[...events].reverse().map((e) => (
              <li key={e.id} className="text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <OrderStatusBadge status={e.status} />
                  <span className="text-[11px] text-slate-500">{formatDateTime(e.created_at)} · {e.actor_role}</span>
                </div>
                {e.note && <p className="mt-1 text-xs text-slate-400">{e.note}</p>}
              </li>
            ))}
          </ul>
        )}
      </Section>

      {role === 'admin' && !['completed', 'cancelled'].includes(order.status) && (
        <div className="p-5">
          {confirm === 'cancel' ? (
            <>
              <p className="mb-3 text-sm text-slate-300">
                Cancel this order?{order.payment_status === 'paid' ? ' The payment will be refunded (sandbox).' : ''} This can't be undone.
              </p>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => setConfirm(null)} disabled={busy}>Keep order</Button>
                <Button size="sm" variant="danger" className="flex-1" loading={busy} onClick={() => changeStatus('cancelled')}>Cancel order</Button>
              </div>
            </>
          ) : (
            <Button size="sm" variant="danger" className="w-full" onClick={() => setConfirm('cancel')}>Cancel order</Button>
          )}
        </div>
      )}
    </div>
  );
}
