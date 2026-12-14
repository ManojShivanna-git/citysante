import redis from '../config/redis'
import { query } from '../config/database'
import { ringShopOwner, ringRider } from '../services/notificationService'

// ─── Alarm repeater ───────────────────────────────────────────────────────
// Re-sends the loud push every INTERVAL until the order is handled
// (shop confirms / rider picks up) or MAX_REPEATS is reached.

const INTERVAL_MS  = 30_000
const MAX_REPEATS  = 10          // ~5 minutes of ringing
const WINDOW_MIN   = 15          // ignore orders older than this

async function bump(key: string): Promise<boolean> {
  const n = await redis.incr(key)
  if (n === 1) await redis.expire(key, 60 * 30)
  return n <= MAX_REPEATS
}

async function tick() {
  try {
    // New orders still waiting for the shop
    const pending = await query(
      `SELECT o.id, o.order_number, o.total_amount, s.owner_id, u.name AS customer_name
         FROM orders o
         JOIN shops s ON s.id = o.shop_id
         JOIN users u ON u.id = o.customer_id
        WHERE o.status = 'pending'
          AND o.created_at > NOW() - INTERVAL '${WINDOW_MIN} minutes'
          AND o.created_at < NOW() - INTERVAL '25 seconds'`
    )
    for (const o of pending.rows) {
      if (await bump(`alert:new_order:${o.id}`)) {
        await ringShopOwner(o.owner_id, o.id, o.order_number, o.customer_name, String(o.total_amount))
      }
    }

    // Assigned deliveries not yet picked up
    const assigned = await query(
      `SELECT o.id, o.order_number, o.rider_id, s.name AS shop_name
         FROM orders o
         JOIN shops s ON s.id = o.shop_id
        WHERE o.status = 'assigned'
          AND o.rider_id IS NOT NULL
          AND o.updated_at > NOW() - INTERVAL '${WINDOW_MIN} minutes'
          AND o.updated_at < NOW() - INTERVAL '25 seconds'`
    )
    for (const o of assigned.rows) {
      if (await bump(`alert:assigned:${o.id}`)) {
        await ringRider(o.rider_id, o.id, o.order_number, o.shop_name)
      }
    }
  } catch (err) {
    console.error('[AlertRepeater] tick failed:', err)
  }
}

export function startAlertRepeater() {
  setInterval(tick, INTERVAL_MS)
  console.log('🔔 Alarm repeater started (every 30s)')
}
