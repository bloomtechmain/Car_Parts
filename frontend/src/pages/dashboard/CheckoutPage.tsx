import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowLeft, Check, CheckCircle2, CreditCard, Lock, MapPin, ShieldCheck, FlaskConical } from 'lucide-react';
import toast from 'react-hot-toast';
import DashboardLayout from '../../components/layout/DashboardLayout';
import Spinner from '../../components/ui/Spinner';
import Button from '../../components/ui/Button';
import api, { apiError } from '../../services/api';
import { cn } from '../../utils/cn';
import { formatPrice } from '../../utils/formatters';
import { SRI_LANKA_DISTRICTS } from '../../utils/orders';
import type { CustomerTicketDetail, Order, ShippingDetails } from '../../types';

type Step = 'option' | 'shipping' | 'payment' | 'done';

const EMPTY_SHIPPING: ShippingDetails = {
  ship_name: '', ship_phone: '', ship_address1: '', ship_address2: '', ship_city: '',
  ship_district: '', ship_postal_code: '', ship_notes: '',
};

const TEST_CARDS = [
  { number: '4242 4242 4242 4242', label: 'Visa — approved' },
  { number: '5555 5555 5555 4444', label: 'Mastercard — approved' },
  { number: '4000 0000 0000 0002', label: 'Declined' },
  { number: '4000 0000 0000 9995', label: 'Insufficient funds' },
];

function Stepper({ step }: { step: Step }) {
  const steps: { key: Step; label: string }[] = [
    { key: 'option', label: 'Option' },
    { key: 'shipping', label: 'Shipping' },
    { key: 'payment', label: 'Payment' },
  ];
  const at = step === 'done' ? 3 : steps.findIndex((s) => s.key === step);
  return (
    <ol className="mb-8 flex items-center gap-2">
      {steps.map((s, i) => (
        <li key={s.key} className="flex flex-1 items-center gap-2">
          <span className={cn(
            'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-semibold',
            i < at ? 'border-green-500 bg-green-500/20 text-green-400' : i === at ? 'border-signal bg-signal text-ink' : 'border-slate-600 text-slate-500',
          )}>
            {i < at ? <Check size={14} strokeWidth={3} /> : i + 1}
          </span>
          <span className={cn('text-sm', i === at ? 'font-semibold text-white' : 'text-slate-400')}>{s.label}</span>
          {i < steps.length - 1 && <span className={cn('h-px flex-1', i < at ? 'bg-green-500/50' : 'bg-slate-700')} />}
        </li>
      ))}
    </ol>
  );
}

export default function CheckoutPage() {
  const { ticketId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const [ticket, setTicket] = useState<CustomerTicketDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [step, setStep] = useState<Step>('option');
  const [replyId, setReplyId] = useState<number | null>(null);
  const [shipping, setShipping] = useState<ShippingDetails>(EMPTY_SHIPPING);
  const [order, setOrder] = useState<Order | null>(null);
  const [saving, setSaving] = useState(false);

  // card
  const [cardName, setCardName] = useState('');
  const [cardNumber, setCardNumber] = useState('');
  const [expiry, setExpiry] = useState('');
  const [cvc, setCvc] = useState('');
  const [payError, setPayError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const t = (await api.get(`/api/customer/tickets/${ticketId}`)).data as CustomerTicketDetail;
        if (cancelled) return;
        setTicket(t);
        const fromUrl = Number(searchParams.get('reply')) || null;
        const initialReply = (fromUrl && t.options.some((o) => o.reply_id === fromUrl) ? fromUrl : null)
          ?? t.order?.reply_id ?? (t.options.length === 1 ? t.options[0].reply_id : null);
        setReplyId(initialReply);

        if (t.order) {
          // Resume an unpaid checkout: prefill the saved shipping details
          const o = (await api.get(`/api/customer/orders/${t.order.id}`)).data as Order;
          if (cancelled) return;
          setOrder(o);
          setShipping({
            ship_name: o.ship_name || '', ship_phone: o.ship_phone || '', ship_address1: o.ship_address1 || '',
            ship_address2: o.ship_address2 || '', ship_city: o.ship_city || '', ship_district: o.ship_district || '',
            ship_postal_code: o.ship_postal_code || '', ship_notes: o.ship_notes || '',
          });
          if (o.status === 'pending_payment') setStep(fromUrl && fromUrl !== o.reply_id ? 'shipping' : 'payment');
        } else {
          const p = (await api.get('/api/customer/profile')).data;
          if (!cancelled) setShipping((s) => ({ ...s, ship_phone: p.phone || '' }));
          if (initialReply) setStep('shipping');
        }
      } catch (err) {
        toast.error(apiError(err, 'Could not load this request'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [ticketId, searchParams]);

  const chosen = useMemo(() => ticket?.options.find((o) => o.reply_id === replyId) || null, [ticket, replyId]);
  const set = (k: keyof ShippingDetails) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setShipping((s) => ({ ...s, [k]: e.target.value }));

  const submitShipping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyId) return;
    if (!/^\d{5}$/.test(shipping.ship_postal_code.trim())) return toast.error('Postal code must be 5 digits');
    if (!shipping.ship_district) return toast.error('Choose a district');
    setSaving(true);
    try {
      const res = await api.post(`/api/customer/tickets/${ticketId}/checkout`, { reply_id: replyId, shipping });
      setOrder(res.data);
      setStep('payment');
    } catch (err) {
      toast.error(apiError(err, 'Could not save your shipping details'));
    } finally {
      setSaving(false);
    }
  };

  const pay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return;
    setPayError('');
    const m = expiry.match(/^(\d{2})\s*\/\s*(\d{2})$/);
    if (!m) return setPayError('Enter the expiry date as MM/YY');
    setSaving(true);
    try {
      const res = await api.post(`/api/customer/orders/${order.id}/pay`, {
        cardholder_name: cardName,
        card_number: cardNumber,
        exp_month: Number(m[1]),
        exp_year: 2000 + Number(m[2]),
        cvc,
      });
      setOrder(res.data);
      setStep('done');
      setCardNumber(''); setCvc('');
    } catch (err) {
      setPayError(apiError(err, 'Payment failed. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  const formatCard = (v: string) => v.replace(/\D/g, '').slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 ');
  const formatExpiry = (v: string) => {
    const d = v.replace(/\D/g, '').slice(0, 4);
    return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
  };

  if (loading) return <DashboardLayout><Spinner className="mt-16" /></DashboardLayout>;

  if (!ticket) {
    return (
      <DashboardLayout>
        <p className="text-slate-400">This request could not be found.</p>
        <Link to="/dashboard/customer" className="mt-4 inline-block text-signal">Back to my requests</Link>
      </DashboardLayout>
    );
  }

  const alreadyPaid = order && order.status !== 'pending_payment' && step !== 'done';
  const amount = chosen?.admin_price ?? (order ? Number(order.amount) : 0);

  return (
    <DashboardLayout>
      <div className="mx-auto max-w-5xl">
        <button onClick={() => navigate('/dashboard/customer')} className="mb-6 flex items-center gap-1.5 text-sm text-slate-400 hover:text-white">
          <ArrowLeft size={15} /> My requests
        </button>

        <div className="grid gap-8 lg:grid-cols-[1fr_340px]">
          <div className="min-w-0">
            <h1 className="mb-1 text-2xl font-bold text-white">Checkout</h1>
            <p className="mb-6 text-sm text-slate-400">{ticket.part_name} · {ticket.car_year} {ticket.car_make} {ticket.car_model}</p>

            {alreadyPaid ? (
              <div className="rounded-2xl border border-green-500/30 bg-green-500/5 p-6">
                <p className="mb-1 font-semibold text-green-400">This order is already paid.</p>
                <p className="mb-4 text-sm text-slate-300">You can follow its delivery in My Orders.</p>
                <Button onClick={() => navigate(`/dashboard/customer/orders?order=${order!.id}`)} arrow>Track my order</Button>
              </div>
            ) : ticket.options.length === 0 ? (
              <p className="text-slate-400">Options for this request aren't ready yet.</p>
            ) : (
              <>
                {step !== 'done' && <Stepper step={step} />}
                <AnimatePresence mode="wait">
                  {step === 'option' && (
                    <motion.div key="option" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                      <div className="space-y-3">
                        {ticket.options.map((o) => (
                          <label
                            key={o.reply_id}
                            className={cn(
                              'flex cursor-pointer items-center justify-between gap-4 rounded-xl border p-4 transition-colors',
                              replyId === o.reply_id ? 'border-signal bg-signal/5' : 'border-navy-border hover:border-slate-500',
                            )}
                          >
                            <div className="flex items-center gap-3">
                              <input type="radio" name="option" className="accent-signal" checked={replyId === o.reply_id} onChange={() => setReplyId(o.reply_id)} />
                              <div>
                                <span className="rounded-full bg-gold px-2.5 py-0.5 text-[11px] font-bold text-navy">OPTION {o.option_number}</span>
                                <p className="mt-1 text-xs text-slate-400">Delivery within {o.delivery_days} day{o.delivery_days === 1 ? '' : 's'}</p>
                              </div>
                            </div>
                            <span className="text-xl font-bold text-gold">{formatPrice(o.admin_price)}</span>
                          </label>
                        ))}
                      </div>
                      <Button className="mt-6" arrow disabled={!replyId} onClick={() => setStep('shipping')}>Continue to shipping</Button>
                    </motion.div>
                  )}

                  {step === 'shipping' && (
                    <motion.form key="shipping" onSubmit={submitShipping} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                      className="rounded-2xl border border-navy-border bg-navy-card p-6">
                      <h2 className="mb-5 flex items-center gap-2 font-semibold text-white"><MapPin size={16} className="text-signal" /> Shipping details</h2>
                      <div className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2">
                        <div>
                          <label className="field-label" htmlFor="ship_name">Recipient full name *</label>
                          <input id="ship_name" required maxLength={120} autoComplete="name" value={shipping.ship_name} onChange={set('ship_name')} className="input-base" placeholder="Nimal Perera" />
                        </div>
                        <div>
                          <label className="field-label" htmlFor="ship_phone">Contact phone *</label>
                          <input id="ship_phone" required type="tel" autoComplete="tel" value={shipping.ship_phone} onChange={set('ship_phone')} className="input-base" placeholder="+94 77 000 0000" />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="field-label" htmlFor="ship_address1">Address line 1 *</label>
                          <input id="ship_address1" required maxLength={200} autoComplete="address-line1" value={shipping.ship_address1} onChange={set('ship_address1')} className="input-base" placeholder="House no. and street" />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="field-label" htmlFor="ship_address2">Address line 2</label>
                          <input id="ship_address2" maxLength={200} autoComplete="address-line2" value={shipping.ship_address2 || ''} onChange={set('ship_address2')} className="input-base" placeholder="Apartment, lane, landmark (optional)" />
                        </div>
                        <div>
                          <label className="field-label" htmlFor="ship_city">City / town *</label>
                          <input id="ship_city" required maxLength={80} autoComplete="address-level2" value={shipping.ship_city} onChange={set('ship_city')} className="input-base" placeholder="Nugegoda" />
                        </div>
                        <div>
                          <label className="field-label" htmlFor="ship_postal_code">Postal code *</label>
                          <input id="ship_postal_code" required inputMode="numeric" maxLength={5} autoComplete="postal-code" value={shipping.ship_postal_code} onChange={set('ship_postal_code')} className="input-base font-mono" placeholder="10250" />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="field-label" htmlFor="ship_district">District *</label>
                          <select id="ship_district" required value={shipping.ship_district} onChange={set('ship_district')} className="input-base">
                            <option value="">Choose a district</option>
                            {SRI_LANKA_DISTRICTS.map((d) => <option key={d} value={d}>{d}</option>)}
                          </select>
                        </div>
                        <div className="sm:col-span-2">
                          <label className="field-label" htmlFor="ship_notes">Delivery instructions</label>
                          <textarea id="ship_notes" maxLength={500} rows={2} value={shipping.ship_notes || ''} onChange={set('ship_notes')} className="input-base resize-none" placeholder="e.g. Call before delivery, deliver after 5 pm (optional)" />
                        </div>
                      </div>
                      <div className="mt-6 flex gap-3">
                        {ticket.options.length > 1 && (
                          <Button type="button" variant="secondary" onClick={() => setStep('option')}>Back</Button>
                        )}
                        <Button type="submit" loading={saving} arrow>Continue to payment</Button>
                      </div>
                    </motion.form>
                  )}

                  {step === 'payment' && order && (
                    <motion.form key="payment" onSubmit={pay} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                      className="rounded-2xl border border-navy-border bg-navy-card p-6">
                      <div className="mb-5 flex items-center justify-between">
                        <h2 className="flex items-center gap-2 font-semibold text-white"><CreditCard size={16} className="text-signal" /> Card payment</h2>
                        <span className="flex items-center gap-1 text-[11px] text-slate-400"><Lock size={12} /> SandboxPay</span>
                      </div>

                      <div className="mb-5 border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                        <p className="mb-2 flex items-center gap-1.5 font-semibold"><FlaskConical size={13} /> Test mode — no real money is charged</p>
                        <p className="mb-2 text-amber-200/80">Use any future expiry date and any 3-digit CVC. Click a test card to fill it in:</p>
                        <div className="flex flex-wrap gap-1.5">
                          {TEST_CARDS.map((c) => (
                            <button key={c.number} type="button" onClick={() => { setCardNumber(c.number); if (!expiry) setExpiry('12/30'); if (!cvc) setCvc('123'); }}
                              className="border border-amber-500/30 px-2 py-1 font-mono text-[11px] hover:bg-amber-500/20">
                              {c.number.slice(-4)} · {c.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-x-6 gap-y-5">
                        <div className="col-span-2">
                          <label className="field-label" htmlFor="cc-name">Name on card</label>
                          <input id="cc-name" required autoComplete="cc-name" value={cardName} onChange={(e) => setCardName(e.target.value)} className="input-base" placeholder="N PERERA" />
                        </div>
                        <div className="col-span-2">
                          <label className="field-label" htmlFor="cc-number">Card number</label>
                          <input id="cc-number" required inputMode="numeric" autoComplete="cc-number" value={cardNumber} onChange={(e) => setCardNumber(formatCard(e.target.value))} className="input-base font-mono tracking-wider" placeholder="1234 5678 9012 3456" />
                        </div>
                        <div>
                          <label className="field-label" htmlFor="cc-exp">Expiry (MM/YY)</label>
                          <input id="cc-exp" required inputMode="numeric" autoComplete="cc-exp" value={expiry} onChange={(e) => setExpiry(formatExpiry(e.target.value))} className="input-base font-mono" placeholder="12/30" />
                        </div>
                        <div>
                          <label className="field-label" htmlFor="cc-csc">CVC</label>
                          <input id="cc-csc" required inputMode="numeric" autoComplete="cc-csc" maxLength={4} value={cvc} onChange={(e) => setCvc(e.target.value.replace(/\D/g, ''))} className="input-base font-mono" placeholder="123" />
                        </div>
                      </div>

                      {payError && <p role="alert" className="mt-4 border-l-2 border-red-500 bg-red-500/10 px-3 py-2 text-sm text-red-300">{payError}</p>}

                      <div className="mt-6 flex gap-3">
                        <Button type="button" variant="secondary" onClick={() => setStep('shipping')} disabled={saving}>Back</Button>
                        <Button type="submit" loading={saving} className="flex-1">
                          <Lock size={14} /> Pay {formatPrice(Number(order.amount))}
                        </Button>
                      </div>
                    </motion.form>
                  )}

                  {step === 'done' && order && (
                    <motion.div key="done" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="rounded-2xl border border-green-500/30 bg-green-500/5 p-8">
                      <CheckCircle2 size={40} className="mb-4 text-green-400" />
                      <h2 className="mb-2 text-2xl font-bold text-white">Payment successful</h2>
                      <p className="mb-6 text-slate-300">Your order <span className="font-mono text-gold">{order.order_number}</span> is confirmed. The supplier will now prepare and ship your part — follow every step in My Orders.</p>
                      <dl className="mb-6 space-y-1 text-sm">
                        <div className="flex gap-3"><dt className="w-28 text-slate-400">Amount paid</dt><dd className="text-white">{formatPrice(Number(order.amount))}</dd></div>
                        {order.card_last4 && <div className="flex gap-3"><dt className="w-28 text-slate-400">Card</dt><dd className="text-white">{order.card_brand} •••• {order.card_last4}</dd></div>}
                        {order.payment_ref && <div className="flex gap-3"><dt className="w-28 text-slate-400">Reference</dt><dd className="font-mono text-white">{order.payment_ref}</dd></div>}
                      </dl>
                      <Button arrow onClick={() => navigate(`/dashboard/customer/orders?order=${order.id}`)}>Track my order</Button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </>
            )}
          </div>

          {/* Summary */}
          <aside className="h-fit rounded-2xl border border-navy-border bg-navy-card p-6 lg:sticky lg:top-24">
            <p className="label mb-4 text-[10px] text-steel">Order summary</p>
            <p className="font-mono text-sm text-gold">{ticket.ticket_number}</p>
            <p className="mt-1 font-semibold text-white">{ticket.part_name}</p>
            <p className="text-sm text-slate-400">{ticket.car_year} {ticket.car_make} {ticket.car_model}</p>
            <div className="my-5 border-t border-dashed border-navy-border" />
            {chosen ? (
              <>
                <div className="flex justify-between text-sm"><span className="text-slate-400">Option</span><span className="text-white">{chosen.option_number}</span></div>
                <div className="mt-1 flex justify-between text-sm"><span className="text-slate-400">Delivery</span><span className="text-white">{chosen.delivery_days} day{chosen.delivery_days === 1 ? '' : 's'}</span></div>
                <div className="mt-1 flex justify-between text-sm"><span className="text-slate-400">Shipping</span><span className="text-white">Included</span></div>
                <div className="mt-5 flex items-end justify-between border-t border-navy-border pt-4">
                  <span className="text-sm text-slate-400">Total</span>
                  <span className="text-2xl font-bold text-gold">{formatPrice(amount)}</span>
                </div>
              </>
            ) : (
              <p className="text-sm text-slate-500">Choose an option to see the total.</p>
            )}
            {step !== 'option' && shipping.ship_address1 && step !== 'shipping' && (
              <div className="mt-5 border-t border-navy-border pt-4 text-xs text-slate-400">
                <p className="mb-1 font-medium text-slate-300">Ship to</p>
                <p>{shipping.ship_name}</p>
                <p>{shipping.ship_address1}{shipping.ship_address2 ? `, ${shipping.ship_address2}` : ''}</p>
                <p>{shipping.ship_city} {shipping.ship_postal_code}, {shipping.ship_district}</p>
              </div>
            )}
            <p className="mt-5 flex items-start gap-2 text-[11px] text-slate-500">
              <ShieldCheck size={14} className="mt-px shrink-0" /> Your request closes once payment is received. Card numbers are never stored — only the last 4 digits.
            </p>
          </aside>
        </div>
      </div>
    </DashboardLayout>
  );
}
