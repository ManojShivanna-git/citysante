import { create } from 'zustand'

/**
 * The delivery location the customer chose on the Home screen (GPS or map picker).
 * Checkout starts from this location instead of a saved default address.
 */
interface LocationState {
  lat: number | null
  lng: number | null
  address: string
  setLocation: (loc: { lat: number; lng: number; address: string }) => void
  clear: () => void
}

export const useLocationStore = create<LocationState>((set) => ({
  lat: null,
  lng: null,
  address: '',
  setLocation: ({ lat, lng, address }) => set({ lat, lng, address }),
  clear: () => set({ lat: null, lng: null, address: '' }),
}))
