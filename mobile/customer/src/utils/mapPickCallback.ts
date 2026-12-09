/**
 * Module-level callback store for the map address picker.
 *
 * Why: React Navigation serialises route params, so you cannot pass a function
 * as a param to MapPickerScreen. Instead, the screen that launches the picker
 * registers a callback here before navigating, and MapPickerScreen calls it
 * on confirm.
 */

export interface MapPickResult {
  address: string   // full formatted address from geocoding
  lat:     number
  lng:     number
  // legacy fields (optional, may be empty)
  street?:  string
  city?:    string
  state?:   string
  pincode?: string
}

type Callback = (result: MapPickResult) => void

let _pending: Callback | null = null

export function setMapPickCallback(cb: Callback) {
  _pending = cb
}

export function callMapPickCallback(result: MapPickResult) {
  if (_pending) {
    _pending(result)
    _pending = null
  }
}
