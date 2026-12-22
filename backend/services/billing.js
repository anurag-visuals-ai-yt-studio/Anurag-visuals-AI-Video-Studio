const crypto = require('crypto');
let RazorpaySdk = null;
try { RazorpaySdk = require('razorpay'); } catch { RazorpaySdk = null; }
const { db, logAudit } = require('../db/database');
const { getSetting } = require('./ai_providers');
const { v4Fallback } = require('./util');

/**
 * 3-Day Free Trial + Subscription & Razorpay Billing Service (INR)
 * - Strictly server-side UTC timestamp enforcement (cannot be bypassed by device clock, cookies, or reinstall!)
 * - Monthly Plan: ₹5,999 INR (30 days)
 * - Yearly Plan:  ₹50,000 INR (365 days)
 * - Owner / Lifetime accounts have permanent access
 */

const PLANS = {
  monthly: {
    id: 'monthly',
    name: 'Monthly Pro Plan',
    priceInr: 5999,
    durationDays: 30,
    durationLabel: '1 Month',
    features: [
      'Unlimited Hindi/English Script Analysis & Scene Planning',
      'Full 1080p 16:9 & 9:16 Video & Shorts Rendering',
      '16 Visual Styles + FFmpeg Clip Editor',
      'YouTube Auto-Upload, Scheduling & Analytics',
      'Priority Support (Anurag Thakkar)',
    ],
  },
  yearly: {
    id: 'yearly',
    name: 'Yearly Studio Plan',
    priceInr: 50000,
    durationDays: 365,
    durationLabel: '1 Year',
    features: [
      'Everything in Monthly Pro Plan',
      'Save ₹21,988/year vs Monthly',
      'Multi-Channel Automation & Priority Queue',
      'Cloud Backup & Version Snapshots',
      'Dedicated Support & Early Feature Updates',
    ],
  },
};

function getAccessStatus(user) {
  if (!user) return { hasAccess: false, status: 'unauthenticated' };
  if (user.is_suspended) return { hasAccess: false, status: 'suspended', reason: 'Account suspended.' };
  if (user.role === 'owner' || user.lifetime_access) {
    return {
      hasAccess: true,
      status: 'lifetime',
      planName: 'Owner Lifetime Access',
      hideSubscription: true,
      trialStart: user.trial_started_at,
      trialExpiry: null,
      remainingMs: null,
    };
  }
  if (user.free_unlocked) {
    return {
      hasAccess: true,
      status: 'free_unlocked',
      planName: 'Free VIP Access (Owner Approved)',
      hideSubscription: true,
      trialStart: user.trial_started_at,
      trialExpiry: null,
      remainingMs: null,
    };
  }

  const now = Date.now();
  const activeSub = db.prepare(`
    SELECT * FROM subscriptions
    WHERE user_id = ? AND status = 'active' AND expires_at > ?
    ORDER BY expires_at DESC LIMIT 1
  `).get(user.id, new Date(now).toISOString());

  if (activeSub) {
    const expMs = new Date(activeSub.expires_at).getTime();
    return {
      hasAccess: true,
      status: 'subscribed',
      planId: activeSub.plan_id,
      planName: activeSub.plan_name,
      subscriptionExpiry: activeSub.expires_at,
      remainingMs: Math.max(0, expMs - now),
      trialStart: user.trial_started_at,
      trialExpiry: user.trial_expires_at,
    };
  }

  // Server-side 3-Day Free Trial check
  const trialExp = user.trial_expires_at ? new Date(user.trial_expires_at).getTime() : 0;
  const remainingMs = Math.max(0, trialExp - now);
  if (remainingMs > 0) {
    return {
      hasAccess: true,
      status: 'trial_active',
      planName: '3-Day Free Trial',
      trialStart: user.trial_started_at,
      trialExpiry: user.trial_expires_at,
      remainingMs,
    };
  }

  return {
    hasAccess: false,
    status: 'trial_expired',
    planName: 'Trial Expired',
    trialStart: user.trial_started_at,
    trialExpiry: user.trial_expires_at,
    remainingMs: 0,
    reason: 'Your 3-day free trial has expired. Upgrade to Monthly (₹5,999) or Yearly (₹50,000) to continue generating and exporting videos.',
  };
}

async function createRazorpayOrder(user, planId) {
  const plan = PLANS[planId];
  if (!plan) throw new Error('Invalid subscription plan selected.');
  const keyId = getSetting('RAZORPAY_KEY_ID');
  const keySecret = getSetting('RAZORPAY_KEY_SECRET');
  if (!keyId || !keySecret) {
    throw new Error('Razorpay payment gateway is not configured on the server (missing RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET). Contact support at anuragthakkar4@gmail.com.');
  }

  const subId = v4Fallback('sub');
  let order;
  if (RazorpaySdk) {
    const rzp = new RazorpaySdk({ key_id: keyId, key_secret: keySecret });
    order = await rzp.orders.create({
      amount: plan.priceInr * 100,
      currency: 'INR',
      receipt: subId,
      notes: { user_id: user.id, plan_id: plan.id },
    });
  } else {
    const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const resp = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: plan.priceInr * 100,
        currency: 'INR',
        receipt: subId,
        notes: { user_id: user.id, plan_id: plan.id },
      }),
    });
    order = await resp.json();
    if (!resp.ok) throw new Error(order.error?.description || 'Failed to create Razorpay order');
  }

  db.prepare(`
    INSERT INTO subscriptions (id, user_id, plan_id, plan_name, amount_inr, status, razorpay_order_id)
    VALUES (?, ?, ?, ?, ?, 'created', ?)
  `).run(subId, user.id, plan.id, plan.name, plan.priceInr, order.id);

  return {
    subscriptionId: subId,
    orderId: order.id,
    amountPaise: order.amount,
    amountInr: plan.priceInr,
    currency: 'INR',
    keyId,
    plan,
  };
}

function activateSubscriptionRecord(sub, paymentId, signature) {
  const plan = PLANS[sub.plan_id];
  const now = new Date();
  const exp = new Date(now.getTime() + (plan?.durationDays || 30) * 86400 * 1000);
  const invoiceNo = `INV-${now.getFullYear()}-${String(Date.now()).slice(-6)}`;
  db.prepare(`
    UPDATE subscriptions SET status='active', razorpay_payment_id=?, razorpay_signature=?, invoice_no=?, starts_at=?, expires_at=?
    WHERE id=?
  `).run(paymentId, signature, invoiceNo, now.toISOString(), exp.toISOString(), sub.id);
  logAudit(sub.user_id, 'subscription_activated', `${sub.plan_id} (${invoiceNo})`);
  return db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(sub.id);
}

function verifyRazorpayPayment({ orderId, paymentId, signature }) {
  const keySecret = getSetting('RAZORPAY_KEY_SECRET');
  if (!keySecret) throw new Error('RAZORPAY_KEY_SECRET not configured');
  if (!orderId || !paymentId || !signature) throw new Error('Missing Razorpay verification fields.');

  const expected = crypto.createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest('hex');
  const sigBuf = Buffer.from(String(signature));
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new Error('Payment signature verification failed.');
  }

  const sub = db.prepare('SELECT * FROM subscriptions WHERE razorpay_order_id = ?').get(orderId);
  if (!sub) throw new Error('Subscription order not found.');
  return activateSubscriptionRecord(sub, paymentId, signature);
}

function verifyRazorpayWebhook(rawBody, signatureHeader) {
  const secret = getSetting('RAZORPAY_WEBHOOK_SECRET');
  if (!secret) throw new Error('RAZORPAY_WEBHOOK_SECRET not configured');
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const sigBuf = Buffer.from(String(signatureHeader || ''));
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new Error('Invalid Razorpay webhook signature');
  }
  const event = JSON.parse(rawBody);
  if (event.event === 'payment.captured') {
    const pay = event.payload?.payment?.entity;
    if (pay?.order_id) {
      const sub = db.prepare('SELECT * FROM subscriptions WHERE razorpay_order_id = ?').get(pay.order_id);
      if (sub && sub.status !== 'active') {
        activateSubscriptionRecord(sub, pay.id, signatureHeader);
      }
    }
  }
  return { ok: true };
}

module.exports = {
  PLANS,
  getAccessStatus,
  createRazorpayOrder,
  verifyRazorpayPayment,
  verifyRazorpayWebhook,
};
