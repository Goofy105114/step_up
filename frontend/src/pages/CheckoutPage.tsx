import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { useCartStore } from '../store/cartStore';
import api from '../lib/api';
import toast from 'react-hot-toast';

function fmt(n: number) { return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n); }

export default function CheckoutPage() {
  const { items, subtotal, clearCart } = useCartStore();
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [policyAccepted, setPolicyAccepted] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [orderId, setOrderId] = useState('');
  const [payment, setPayment] = useState('cod');
  const [paymentPending, setPaymentPending] = useState(false);
  const [paymentRequiresManualReview, setPaymentRequiresManualReview] = useState(false);
  const [couponCode, setCouponCode] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<any>(null);
  const [couponLoading, setCouponLoading] = useState(false);
  const [addr, setAddr] = useState({ full_name: '', email: '', phone: '', line1: '', line2: '', city: '', state: '', postal_code: '', country: 'India' });
  const [pincodeLoading, setPincodeLoading] = useState(false);
  const [pincodeMessage, setPincodeMessage] = useState('');
  const [selectedAddressId, setSelectedAddressId] = useState('');
  const [addressChoiceInitialized, setAddressChoiceInitialized] = useState(false);
  const { data: savedAddressesData } = useQuery({
    queryKey: ['user-addresses'],
    queryFn: () => api.get('/users/addresses').then(r => r.data),
  });
  const savedAddresses = savedAddressesData?.data || [];
  const { data: paymentStatus, isLoading: paymentStatusLoading, isError: paymentStatusError } = useQuery({
    queryKey: ['payment-readiness'],
    queryFn: () => api.get('/payments/status').then(response => response.data.data as { provider: string; available: boolean }),
    retry: false,
    staleTime: 30_000,
  });
  const paymentReady = paymentStatus?.available === true;
  const { data: publishedPolicies = [], isLoading: policiesLoading } = useQuery({
    queryKey: ['legal-policy-index'],
    queryFn: () => api.get('/legal').then(response => response.data.data as Array<{ slug: string; title: string; content_hash: string }>),
    retry: false,
  });
  const requiredPolicySlugs = ['privacy', 'terms', 'shipping', 'returns'];
  const checkoutPoliciesReady = requiredPolicySlugs.every(slug => publishedPolicies.some(policy => policy.slug === slug && /^[a-f0-9]{64}$/.test(policy.content_hash)));

  useEffect(() => {
    if (!savedAddresses.length || addressChoiceInitialized) return;
    const preferred = savedAddresses.find((address: any) => address.is_default) || savedAddresses[0];
    if (!preferred) return;
    setSelectedAddressId(preferred.id);
    setAddressChoiceInitialized(true);
    setAddr(current => (current.full_name || current.phone || current.line1 || current.city || current.state || current.postal_code) ? current : ({
      ...current,
      full_name: preferred.full_name || current.full_name,
      phone: preferred.phone || current.phone,
      line1: preferred.line1 || '',
      line2: preferred.line2 || '',
      city: preferred.city || '',
      state: preferred.state || '',
      postal_code: preferred.postal_code || '',
      country: preferred.country || 'India',
    }));
  }, [savedAddresses, addressChoiceInitialized]);


  const setA = (k: string, v: string) => setAddr(a => ({ ...a, [k]: v }));

  const chooseSavedAddress = (id: string) => {
    setAddressChoiceInitialized(true);
    setSelectedAddressId(id);
    const selected = savedAddresses.find((address: any) => address.id === id);
    if (!selected) return;
    setAddr(current => ({
      ...current,
      full_name: selected.full_name || '',
      phone: selected.phone || '',
      line1: selected.line1 || '',
      line2: selected.line2 || '',
      city: selected.city || '',
      state: selected.state || '',
      postal_code: selected.postal_code || '',
      country: selected.country || 'India',
    }));
    setPincodeMessage('');
  };

  const lookupPincode = async () => {
    const pin = addr.postal_code.trim();
    if (!/^\d{6}$/.test(pin)) return;
    setPincodeLoading(true);
    setPincodeMessage('');
    try {
      const response = await api.get('/pincode/' + pin);
      const location = response.data.data;
      setAddr(current => ({ ...current, city: location.district || current.city, state: location.state || current.state }));
      setPincodeMessage('Location found: ' + location.district + ', ' + location.state);
    } catch (error: any) {
      setPincodeMessage(error.response?.data?.message || 'Could not verify this PIN code. You can still enter city and state manually.');
    } finally {
      setPincodeLoading(false);
    }
  };

  const applyCoupon = async () => {
    if (!couponCode.trim()) return;
    setCouponLoading(true);
    try {
      const res = await api.post('/cart/apply-coupon', { code: couponCode });
      setAppliedCoupon(res.data.data);
      toast.success('Coupon applied! 🎉');
    } catch (e: any) { toast.error(e.response?.data?.message || 'Invalid coupon'); }
    finally { setCouponLoading(false); }
  };

  const validateAddress = () => {
    if (!addr.full_name.trim() || !addr.phone.trim() || !addr.line1.trim() || !addr.city.trim() || !addr.state.trim() || !addr.postal_code.trim()) {
      toast.error('Complete all required delivery fields'); return false;
    }
    const phoneDigits = addr.phone.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
    if (!/^[6-9]\d{9}$/.test(phoneDigits)) { toast.error('Enter a valid 10-digit Indian mobile number'); return false; }
    if (!/^\d{6}$/.test(addr.postal_code.trim())) { toast.error('Enter a valid 6-digit Indian PIN code'); return false; }
    if (addr.country !== 'India') { toast.error('STEPUP currently delivers within India only'); return false; }
    return true;
  };

  const placeOrder = async () => {
    if (payment === 'razorpay' && !paymentReady) { toast.error('Online payments are not configured yet. Your order has not been placed.'); return; }
    if (!checkoutPoliciesReady || !policyAccepted) { toast.error('Review and accept the published STEPUP policies before placing your order.'); return; }
    const policy_acceptances = requiredPolicySlugs.map(slug => {
      const policy = publishedPolicies.find(item => item.slug === slug)!;
      return { slug, content_hash: policy.content_hash };
    });
    if (!validateAddress()) return;
    if (items.some((item: any) => item.is_active === false || Number(item.stock_qty) < 1 || Number(item.quantity) > Number(item.stock_qty))) {
      toast.error('One or more cart items are unavailable or exceed current stock. Return to your bag and review quantities.');
      return;
    }
    if (addr.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr.email.trim())) {
      toast.error('Enter a valid email address or leave the email field blank.');
      return;
    }
    setPlacing(true);
    try {
      if (payment === 'razorpay') {
        setPaymentPending(true);
        const scriptUrl = 'https://checkout.razorpay.com/v1/checkout.js';
        const loaded = await new Promise<boolean>((resolve) => {
          if ((window as any).Razorpay) return resolve(true);
          const script = document.createElement('script');
          script.src = scriptUrl;
          script.onload = () => resolve(true);
          script.onerror = () => resolve(false);
          document.body.appendChild(script);
        });
        if (!loaded) throw new Error('Secure payment checkout could not be loaded. Your order has not been placed. Please retry later.');
        const created = await api.post('/payments/create-order', { shipping_address: addr, coupon_code: appliedCoupon?.code, policy_acceptances });
        const paymentOrder = created.data.data;
        await new Promise<void>((resolve, reject) => {
          const RazorpayConstructor = (window as any).Razorpay;
          const checkout = new RazorpayConstructor({
            key: paymentOrder.key_id,
            amount: paymentOrder.amount,
            currency: paymentOrder.currency,
            name: 'STEPUP',
            description: `Order ${paymentOrder.order_number}`,
            order_id: paymentOrder.razorpay_order_id,
            prefill: { name: addr.full_name, email: addr.email, contact: addr.phone },
            notes: { order_number: paymentOrder.order_number },
            theme: { color: '#1f2937' },
            handler: async (response: any) => {
              try {
                const verified = await api.post('/payments/verify', response);
                setOrderId(verified.data.data.order_number);
                setPaymentRequiresManualReview(verified.data.data.requires_manual_review === true);
                await clearCart();
                setStep(3);
                resolve();
              } catch (error) { reject(error); }
            },
            modal: { ondismiss: async () => { try { await api.post('/payments/cancel', { order_id: paymentOrder.order_id }); } catch { /* Keep the order available for status review if Razorpay cannot confirm cancellation. */ } reject(new Error('Payment window closed. Your cart is still available; check My Orders before retrying.')); } },
          });
          checkout.on('payment.failed', async (response: any) => { try { await api.post('/payments/cancel', { order_id: paymentOrder.order_id }); } catch { /* Keep the order available for status review if payment state cannot be confirmed. */ } reject(new Error(response.error?.description || 'Payment failed. Your cart is still available.')); });
          checkout.open();
        });
      } else {
        const res = await api.post('/orders', { shipping_address: addr, payment_method: 'cod', coupon_code: appliedCoupon?.code, policy_acceptances });
        setOrderId(res.data.data.order_number);
        await clearCart();
        setStep(3);
      }
    } catch (e: any) { toast.error(e.response?.data?.message || e.message || 'Unable to complete checkout'); }
    finally { setPlacing(false); setPaymentPending(false); }
  };

  if (step === 3) return (
    <div className="bg-surface min-h-screen flex items-center justify-center p-6">
      <div className="max-w-2xl w-full">
        <div className="card p-space-xl md:p-16 relative overflow-hidden">
          <div className="absolute -top-12 left-1/2 -translate-x-1/2 w-96 h-96 bg-primary-fixed/20 rounded-full blur-3xl pointer-events-none" />
          <div className="relative">
            <div className="flex items-start gap-space-md mb-space-lg">
              <div className="relative shrink-0">
                <div className="w-16 h-16 rounded-full bg-secondary-container flex items-center justify-center shadow-md">
                  <span className="material-symbols-outlined text-[34px] text-on-secondary-container">check_circle</span>
                </div>
                </div>
              <div>
                <div className="flex flex-wrap items-center gap-space-xs mb-2">
                  <span className="bg-primary-fixed text-on-primary-fixed text-label-badge font-bold px-space-sm py-0.5 rounded-full uppercase">{paymentRequiresManualReview ? 'Payment review required' : 'Order Confirmed'}</span>
                  
                </div>
                <h1 className="text-headline-lg font-semibold text-primary tracking-tight mb-2">{paymentRequiresManualReview ? `Payment received for ${orderId}` : `Order ${orderId} placed`}</h1>
                <p className="text-body-lg text-on-surface-variant">{paymentRequiresManualReview ? 'Your payment was captured after this order was cancelled. Fulfilment remains cancelled and our team must review the payment for a refund. Do not place another order for this payment.' : 'Your order has been received. Payment and fulfilment status will be available in My Orders.'}</p>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row gap-space-md">
              <button onClick={() => navigate('/orders')} className="btn-primary flex-1 py-4 text-title-md font-semibold justify-center">
                <span className="material-symbols-outlined text-[20px]">local_shipping</span>
                Track My Order
              </button>
              <Link to="/shop" className="btn-outline flex-1 py-4 text-title-md font-semibold justify-center">Continue Shopping</Link>
            </div>
            <p className="text-body-sm text-on-surface-variant text-center mt-space-md">
              <span className="material-symbols-outlined text-[16px] text-secondary align-middle mr-1">verified_user</span>
              Your order details are available in your account.
            </p>
          </div>
        </div>
      </div>
    </div>
  );

  if (items.length === 0 && step !== 3) return (
    <div className="bg-surface min-h-screen flex items-center justify-center p-6">
      <div className="max-w-md text-center">
        <span className="material-symbols-outlined text-5xl text-outline-variant">shopping_bag</span>
        <h1 className="mt-4 text-2xl font-semibold text-primary">Your shopping bag is empty</h1>
        <p className="mt-3 text-sm leading-7 text-on-surface-variant">Add a product before continuing to checkout.</p>
        <Link to="/shop" className="btn-primary mt-6 inline-flex px-7 py-3">Browse footwear</Link>
      </div>
    </div>
  );

  return (
    <div className="bg-surface min-h-screen">
      <section className="max-w-site w-full mx-auto px-margin-mobile md:px-margin pt-space-md pb-space-lg">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-space-sm mb-space-lg">
          <div>
            <div className="inline-flex items-center gap-space-xs px-space-md py-space-xs rounded-full bg-surface-container text-primary text-label-badge font-bold uppercase tracking-[0.06em] mb-space-xs">
              <span className="material-symbols-outlined text-[15px] text-secondary">verified_user</span>
              Secure checkout
            </div>
            <h1 className="text-headline-lg font-semibold text-primary tracking-tight">Checkout</h1>
          </div>
          <div className="flex items-center gap-space-md text-on-surface-variant text-body-sm">
            <span className="flex items-center gap-1.5"><span className="material-symbols-outlined text-secondary text-[18px]">lock</span> Secure checkout</span>
            <span className="opacity-30">•</span>
            
          </div>
        </div>
        {/* Step indicator */}
        <div className="flex items-center gap-space-xs text-label-badge font-bold uppercase tracking-[0.06em] text-outline mb-space-xl">
          <span className={step >= 1 ? 'text-primary font-bold' : ''}>01 Bag</span>
          <span className="material-symbols-outlined text-[14px]">chevron_right</span>
          <span className={step >= 2 ? 'text-primary font-bold' : ''}>02 Delivery Details</span>
          <span className="material-symbols-outlined text-[14px]">chevron_right</span>
          <span className={step >= 3 ? 'text-primary font-bold' : ''}>03 Payment</span>
        </div>
      </section>

      <section className="max-w-site w-full mx-auto px-margin-mobile md:px-margin pb-space-xl">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-space-lg xl:gap-space-xl items-start">
          <div className="lg:col-span-7 flex flex-col gap-space-lg">

            {/* Step 1: Delivery */}
            {step === 1 && (
              <div className="card p-space-lg md:p-space-xl">
                <div className="flex items-center justify-between mb-space-md">
                  <span className="text-label-badge font-bold uppercase tracking-[0.06em] text-on-surface-variant">Step 01 • Delivery Address</span>
                </div>
                <div className="space-y-space-md">
                  {savedAddresses.length > 0 && (
                    <div>
                      <label className="label" htmlFor="checkout-saved-address">Use a saved delivery address</label>
                      <select id="checkout-saved-address" value={selectedAddressId} onChange={e => chooseSavedAddress(e.target.value)} className="input-field">
                        <option value="">Enter a different address</option>
                        {savedAddresses.map((address: any) => (
                          <option key={address.id} value={address.id}>{address.label || 'Address'} · {address.city} · {address.postal_code}{address.is_default ? ' (Default)' : ''}</option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-space-md">
                    {[
                      { key: 'full_name', label: 'Full Name *', placeholder: 'Name for delivery', icon: 'person', autoComplete: 'name', required: true },
                      { key: 'email', label: 'Email', placeholder: 'name@example.com', icon: 'mail', type: 'email', autoComplete: 'email' },
                    ].map(({ key, label, placeholder, icon, type, autoComplete, required }) => (
                      <div key={key}>
                        <label className="label" htmlFor={`checkout-${key}`}>{label}</label>
                        <div className="relative">
                          <span className="material-symbols-outlined absolute left-4 top-1/2 -translate-y-1/2 text-outline text-[20px] pointer-events-none">{icon}</span>
                          <input id={`checkout-${key}`} type={type || 'text'} placeholder={placeholder} autoComplete={autoComplete} required={required} value={(addr as any)[key]} onChange={e => setA(key, e.target.value)}
                            className="input-field pl-12" />
                        </div>
                      </div>
                    ))}
                  </div>
                  <div>
                    <label className="label" htmlFor="checkout-phone">Mobile Number *</label>
                    <div className="relative">
                      <span className="material-symbols-outlined absolute left-4 top-1/2 -translate-y-1/2 text-outline text-[20px] pointer-events-none">sms</span>
                      <input id="checkout-phone" type="tel" required inputMode="numeric" autoComplete="tel-national" placeholder="98765 43210" value={addr.phone} onChange={e => setA('phone', e.target.value)} className="input-field pl-12" />
                    </div>
                    <p className="text-body-sm text-outline mt-1">Your order confirmation will be available after checkout.</p>
                  </div>
                  <div>
                    <label className="label" htmlFor="checkout-line1">Street Address *</label>
                    <div className="relative">
                      <span className="material-symbols-outlined absolute left-4 top-1/2 -translate-y-1/2 text-outline text-[20px] pointer-events-none">my_location</span>
                      <input id="checkout-line1" type="text" required autoComplete="address-line1" placeholder="House number and street name" value={addr.line1} onChange={e => setA('line1', e.target.value)} className="input-field pl-12" />
                    </div>
                  </div>
                  <div>
                    <label className="label" htmlFor="checkout-line2">Apartment / landmark</label>
                    <input id="checkout-line2" type="text" autoComplete="address-line2" placeholder="Apartment, floor or nearby landmark" value={addr.line2} onChange={e => setA('line2', e.target.value)} className="input-field" />
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-space-md">
                    <div className="col-span-2 sm:col-span-1">
                      <label className="label" htmlFor="checkout-city">City *</label>
                      <input id="checkout-city" type="text" required autoComplete="address-level2" placeholder="City" value={addr.city} onChange={e => setA('city', e.target.value)} className="input-field" />
                    </div>
                    <div>
                      <label className="label" htmlFor="checkout-state">State *</label>
                      <input id="checkout-state" type="text" required autoComplete="address-level1" placeholder="State or union territory" value={addr.state} onChange={e => setA('state', e.target.value)} className="input-field" />
                    </div>
                    <div>
                      <label className="label" htmlFor="checkout-postal-code">Pincode *</label>
                      <input id="checkout-postal-code" type="text" required autoComplete="postal-code" placeholder="6-digit PIN code" inputMode="numeric" maxLength={6} value={addr.postal_code} onChange={e => { setA('postal_code', e.target.value.replace(/\D/g, '').slice(0, 6)); setPincodeMessage(''); }} onBlur={lookupPincode} className="input-field" />
                      {pincodeLoading && <p className="text-body-sm text-on-surface-variant mt-1">Looking up PIN code…</p>}
                      {!!pincodeMessage && <p className="text-body-sm text-on-surface-variant mt-1" role="status">{pincodeMessage}</p>}
                    </div>
                  </div>
                  <button onClick={() => { if (validateAddress()) setStep(2); }} className="w-full h-[52px] bg-primary-container text-on-primary rounded-full text-label-md font-semibold uppercase tracking-[0.04em] shadow-primary hover:bg-primary transition-all flex items-center justify-center gap-2 group mt-2">
                    Continue to Payment
                    <span className="material-symbols-outlined text-[18px] group-hover:translate-x-1 transition-transform">arrow_forward</span>
                  </button>
                </div>
              </div>
            )}

            {/* Step 2: Payment */}
            {step === 2 && (
              <>
                <div className="card p-space-lg md:p-space-xl">
                  <span className="text-label-badge font-bold uppercase tracking-[0.06em] text-on-surface-variant block mb-space-md">Step 02 • Payment Method</span>
                  <div className="space-y-3 mb-space-md">
                    <label className={`flex items-center gap-3 rounded-xl border p-space-md cursor-pointer ${payment === 'cod' ? 'border-primary bg-surface-container-low' : 'border-outline-variant/40'}`}>
                      <input type="radio" name="payment-method" value="cod" checked={payment === 'cod'} onChange={() => setPayment('cod')} />
                      <span className="material-symbols-outlined text-[24px] text-primary">payments</span>
                      <span><span className="block text-label-md font-semibold text-on-surface">Cash on Delivery</span><span className="block text-body-sm text-on-surface-variant">Pay in Indian Rupees when your order arrives.</span></span>
                    </label>
                    <label className={`flex items-center gap-3 rounded-xl border p-space-md cursor-pointer ${payment === 'razorpay' ? 'border-primary bg-surface-container-low' : 'border-outline-variant/40'} ${!paymentReady ? 'opacity-60' : ''}`}>
                      <input type="radio" name="payment-method" value="razorpay" checked={payment === 'razorpay'} disabled={!paymentReady || paymentStatusLoading || paymentStatusError} onChange={() => setPayment('razorpay')} />
                      <span className="material-symbols-outlined text-[24px] text-primary">credit_card</span>
                      <span>
                        <span className="block text-label-md font-semibold text-on-surface">UPI, Cards & Netbanking</span>
                        <span className="block text-body-sm text-on-surface-variant">Secure checkout powered by Razorpay. Order confirmation follows verified payment.</span>
                      </span>
                    </label>
                    {paymentStatusLoading ? (
                      <p className="text-body-sm text-on-surface-variant" role="status">Checking secure payment availability…</p>
                    ) : !paymentReady ? (
                      <p className="text-body-sm text-on-surface-variant" role="status">
                        Online payments are temporarily unavailable until STEPUP’s Razorpay merchant credentials and webhook are configured. Cash on Delivery remains available.
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="card p-space-lg">
                  <span className="text-label-badge font-bold uppercase tracking-[0.06em] text-on-surface-variant block mb-space-md">Step 03 • Promo Code</span>
                  <div className="flex gap-space-sm">
                    <input value={couponCode} onChange={e => setCouponCode(e.target.value.toUpperCase())} disabled={!!appliedCoupon}
                      placeholder="Enter discount code" className="input-field flex-1 h-11" />
                    {appliedCoupon
                      ? <button onClick={() => { setAppliedCoupon(null); setCouponCode(''); }} className="px-space-md text-label-md font-semibold text-error hover:text-error/80">Remove</button>
                      : <button onClick={applyCoupon} disabled={couponLoading || !couponCode} className="btn-primary px-space-md py-space-xs h-11">
                          {couponLoading ? '...' : 'Apply'}
                        </button>
                    }
                  </div>
                  {appliedCoupon && <p className="text-body-sm text-secondary font-semibold mt-2 flex items-center gap-1"><span className="material-symbols-outlined text-[16px]">check_circle</span>Coupon applied!</p>}
                </div>

                <div className="rounded-xl border border-outline-variant/40 bg-surface-container-low p-4">
                  {policiesLoading ? <p className="text-sm text-on-surface-variant">Checking current store policies…</p> : !checkoutPoliciesReady ? (
                    <p role="alert" className="text-sm leading-6 text-on-surface-variant">Checkout is temporarily unavailable because STEPUP has not published all required customer policies. Please try again later.</p>
                  ) : (
                    <>
                      <label className="flex items-start gap-3 text-sm leading-6 text-on-surface">
                        <input type="checkbox" checked={policyAccepted} onChange={event => setPolicyAccepted(event.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-current" />
                        <span>I have read and agree to the STEPUP <Link to="/policies/terms" target="_blank" rel="noreferrer" className="font-semibold underline">Terms of Use</Link>, <Link to="/policies/privacy" target="_blank" rel="noreferrer" className="font-semibold underline">Privacy Policy</Link>, <Link to="/policies/shipping" target="_blank" rel="noreferrer" className="font-semibold underline">Shipping Policy</Link> and <Link to="/policies/returns" target="_blank" rel="noreferrer" className="font-semibold underline">Returns & Refund Policy</Link>.</span>
                      </label>
                    </>
                  )}
                </div>

                <div className="flex flex-col-reverse sm:flex-row gap-space-sm">
                  <button type="button" onClick={() => setStep(1)} disabled={placing} className="btn-outline flex-1 py-4 text-title-md font-semibold justify-center">Back to delivery details</button>
                  <button onClick={placeOrder} disabled={placing || (payment === 'razorpay' && (paymentStatusLoading || !paymentReady)) || !checkoutPoliciesReady || !policyAccepted} className="flex-1
                  h-[52px] bg-primary-container text-on-primary rounded-full text-label-md font-semibold uppercase tracking-[0.04em] shadow-primary hover:bg-primary transition-all flex items-center justify-center gap-2 disabled:opacity-50">
                  <span className="material-symbols-outlined text-[18px]">lock</span>
                  {placing ? (paymentPending ? 'Opening secure payment…' : 'Placing Order...') : payment === 'razorpay' ? 'Pay Securely with Razorpay' : 'Place Order — Cash on Delivery'}
                  {!placing && <span className="material-symbols-outlined text-[18px]">arrow_forward</span>}
                </button>
                </div>
                <p className="text-body-sm text-on-surface-variant text-center">Prices and order totals are displayed in INR (₹).</p>
              </>
            )}
          </div>

          {/* Order summary sidebar */}
          <div className="lg:col-span-5 sticky top-32 flex flex-col gap-space-md">
            <div className="card p-space-lg">
              <h3 className="text-title-md font-semibold text-primary mb-space-md">Order summary</h3>
              <div className="space-y-space-sm max-h-64 overflow-y-auto pr-1 mb-space-md">
                {items.map((item: any) => (
                  <div key={item.id} className="flex items-center gap-space-md">
                    <div className="w-16 h-16 rounded-DEFAULT bg-surface-container-low overflow-hidden shrink-0">
                      {item.image_url && <img src={item.image_url} alt={item.name} className="w-full h-full object-cover" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-label-md font-semibold text-on-surface line-clamp-1">{item.name}</p>
                      <p className="text-body-sm text-on-surface-variant">Size {item.size} · Qty {item.quantity}</p>
                    </div>
                    <span className="text-label-md font-semibold text-on-surface shrink-0">{fmt(item.unit_price * item.quantity)}</span>
                  </div>
                ))}
              </div>
              <div className="border-t border-outline-variant/20 pt-space-md space-y-space-sm">
                <div className="flex justify-between text-body-md text-on-surface-variant"><span>Cart subtotal</span><span>{fmt(subtotal)}</span></div>
                {appliedCoupon && <p className="text-body-sm text-secondary font-semibold">Coupon {appliedCoupon.code} applied. Final discount is confirmed when the order is created.</p>}
                <div className="border-t border-outline-variant/20 pt-space-sm">
                  <p className="text-body-sm text-on-surface-variant">Shipping charges, applicable taxes and the final payable amount are calculated and confirmed by STEPUP when you place the order.</p>
                </div>
              </div>
            </div>
            <div className="card p-space-md bg-surface-container-low text-center">
              <p className="text-body-sm text-on-surface-variant flex items-center justify-center gap-1">
                <span className="material-symbols-outlined text-[16px] text-secondary">receipt_long</span>
                An order summary will appear in your account only after a successful, verified payment.
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
