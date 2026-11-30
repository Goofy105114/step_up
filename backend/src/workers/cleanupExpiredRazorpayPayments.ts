import pool from '../db/pool';
import { fetchRazorpayOrderPayments } from '../services/razorpay';

const BATCH_SIZE = 50;
const RESERVATION_TTL_MINUTES = 30;

type Candidate = {
  id: string;
  payment_intent_id: string;
  coupon_id: string | null;
  status: string;
  payment_status: string;
};

async function expireOne(orderId: string): Promise<'expired' | 'still_active' | 'skipped'> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query(
      `SELECT id,payment_intent_id,coupon_id,status,payment_status
       FROM orders
       WHERE id=$1
       FOR UPDATE SKIP LOCKED`,
      [orderId],
    );
    const order = locked.rows[0] as Candidate | undefined;
    if (!order || order.payment_status !== 'pending' || order.status === 'cancelled') {
      await client.query('COMMIT');
      return 'skipped';
    }

    // Never release stock based only on local age. Confirm with Razorpay first.
    // An authorized/captured payment stays reserved for normal verification/webhook handling.
    const payments = await fetchRazorpayOrderPayments(order.payment_intent_id);
    if (payments.some((payment: any) => ['authorized', 'captured'].includes(payment.status))) {
      await client.query('COMMIT');
      return 'still_active';
    }
    // Unknown provider states fail closed. Only an empty payment list or a list
    // consisting entirely of terminal failed/cancelled attempts is safe to expire.
    if (payments.some((payment: any) => !['failed', 'cancelled'].includes(payment.status))) {
      await client.query('COMMIT');
      return 'still_active';
    }

    const items = await client.query(
      'SELECT variant_id,quantity FROM order_items WHERE order_id=$1',
      [order.id],
    );
    for (const item of items.rows) {
      const restored = await client.query(
        'UPDATE product_variants SET stock_qty=stock_qty+$1 WHERE id=$2 RETURNING id',
        [item.quantity, item.variant_id],
      );
      if (restored.rowCount !== 1) {
        throw new Error(`Cannot restore inventory for expired Razorpay order ${order.id}`);
      }
    }

    const updated = await client.query(
      `UPDATE orders
       SET status='cancelled',payment_status='failed',updated_at=NOW()
       WHERE id=$1 AND payment_status='pending' AND status<>'cancelled'
       RETURNING id`,
      [order.id],
    );
    if (updated.rowCount !== 1) {
      throw new Error(`Order state changed while expiring Razorpay order ${order.id}`);
    }
    if (order.coupon_id) {
      await client.query(
        'UPDATE coupons SET used_count=GREATEST(0,used_count-1) WHERE id=$1',
        [order.coupon_id],
      );
    }
    await client.query(
      'INSERT INTO order_status_history (order_id,status,note) VALUES ($1,$2,$3)',
      [order.id, 'cancelled', 'Unpaid Razorpay checkout expired after 30 minutes; provider state checked and reserved stock released'],
    );
    await client.query('COMMIT');
    return 'expired';
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function main(): Promise<void> {
  const client = await pool.connect();
  let candidates: { id: string }[] = [];
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT id
       FROM orders
       WHERE payment_method='razorpay'
         AND payment_status='pending'
         AND status<>'cancelled'
         AND payment_intent_id IS NOT NULL
         AND created_at < NOW() - ($1::text || ' minutes')::interval
       ORDER BY created_at ASC
       LIMIT $2
       FOR UPDATE SKIP LOCKED`,
      [RESERVATION_TTL_MINUTES, BATCH_SIZE],
    );
    candidates = result.rows;
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  let expired = 0;
  let active = 0;
  let skipped = 0;
  for (const candidate of candidates) {
    const result = await expireOne(candidate.id);
    if (result === 'expired') expired += 1;
    else if (result === 'still_active') active += 1;
    else skipped += 1;
  }
  console.log('[razorpay-cleanup] completed', {
    examined: candidates.length,
    expired,
    stillActive: active,
    skipped,
  });
}

main()
  .catch(error => {
    console.error('[razorpay-cleanup] failed; reservations were not force-expired', error instanceof Error ? error.message : 'unknown error');
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
