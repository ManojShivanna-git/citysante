import { create } from 'zustand'
import type { ActiveOrder } from '../types'

// orders       = every order the rider currently holds, in delivery-route order
// activeOrder  = the one the rider has opened (selected) to work on
interface OrderState {
  orders: ActiveOrder[]
  activeOrder: ActiveOrder | null
  setOrders: (orders: ActiveOrder[]) => void
  setActiveOrder: (order: ActiveOrder | null) => void
}

export const useOrderStore = create<OrderState>((set) => ({
  orders: [],
  activeOrder: null,

  // From the server poll: refresh the list; keep the selection if it still exists.
  setOrders: (orders) => set((s) => ({
    orders,
    activeOrder: s.activeOrder ? (orders.find((o) => o.id === s.activeOrder!.id) ?? null) : null,
  })),

  // null = the selected order is finished (delivered) → drop it from the list.
  setActiveOrder: (order) => set((s) => {
    if (!order) {
      return { activeOrder: null, orders: s.orders.filter((o) => o.id !== s.activeOrder?.id) }
    }
    return { activeOrder: order, orders: s.orders.map((o) => (o.id === order.id ? { ...o, ...order } : o)) }
  }),
}))
