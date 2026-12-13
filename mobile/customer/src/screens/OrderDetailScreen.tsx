import { useCallback, useEffect, useRef, useState } from 'react'
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet,
  ActivityIndicator, Alert, RefreshControl, TextInput, Linking, Animated,
} from 'react-native'
import { useFocusEffect, useRoute } from '@react-navigation/native'
import { Ionicons } from '@expo/vector-icons'
import { io, Socket } from 'socket.io-client'
import { WebView } from 'react-native-webview'
import { orderApi, API_BASE } from '../api/api'
import * as SecureStore from 'expo-secure-store'
import type { Order } from '../types'
import { RED, GREEN } from '../theme'

// Socket.IO server root (strip "/api" suffix)
const SOCKET_URL = API_BASE.replace(/\/api\/?$/, '')

const LIVE_STATUSES = new Set(['assigned', 'picked_up', 'out_for_delivery'])

interface GpsPoint { lat: number; lng: number }

// ─── Animated pulse dot ──────────────────────────────────────────────────────
function PulseDot({ color = GREEN }: { color?: string }) {
  const scale = useRef(new Animated.Value(1)).current
  useEffect(() => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(scale, { toValue: 1.5, duration: 700, useNativeDriver: true }),
        Animated.timing(scale, { toValue: 1,   duration: 700, useNativeDriver: true }),
      ])
    ).start()
  }, [])
  return (
    <View style={{ width: 16, height: 16, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={{
        width: 10, height: 10, borderRadius: 5,
        backgroundColor: color, transform: [{ scale }],
      }} />
    </View>
  )
}

// ─── Star picker ─────────────────────────────────────────────────────────────
function StarPicker({ value, onChange, size = 26 }: { value: number; onChange: (n: number) => void; size?: number }) {
  return (
    <View style={{ flexDirection: 'row', gap: 4 }}>
      {[1, 2, 3, 4, 5].map((n) => (
        <TouchableOpacity key={n} onPress={() => onChange(n)} hitSlop={6}>
          <Ionicons name={n <= value ? 'star' : 'star-outline'} size={size} color={RED} />
        </TouchableOpacity>
      ))}
    </View>
  )
}

const STEPS = ['pending', 'confirmed', 'packed', 'assigned', 'picked_up', 'out_for_delivery', 'delivered']
const STEP_LABELS: Record<string, string> = {
  pending:          'Order Placed',
  confirmed:        'Confirmed',
  packed:           'Packed',
  assigned:         'Rider Assigned',
  picked_up:        'Picked Up',
  out_for_delivery: 'On the Way',
  delivered:        'Delivered',
}
const STATUS_COLOR: Record<string, string> = {
  pending:          '#f59e0b',
  confirmed:        '#3b82f6',
  packed:           '#8b5cf6',
  assigned:         '#06b6d4',
  picked_up:        RED,
  out_for_delivery: RED,
  delivered:        GREEN,
  cancelled:        '#ef4444',
}

function formatAddress(addr: string | Record<string, string> | unknown): string {
  if (!addr) return '—'
  if (typeof addr === 'string') return addr
  if (typeof addr === 'object') return (addr as any).street || JSON.stringify(addr)
  return String(addr)
}

function fmt(val: any): string {
  const n = Number(val ?? 0)
  return isNaN(n) ? '0.00' : n.toFixed(2)
}

// ─── Live tracking card (map + ETA + rider) ──────────────────────────────────
const GMAPS_KEY = 'AIzaSyA6Gm_6407ncfVIk7Z_rB_LIvEIkLhTN1g'

function toNum(v: any): number | null {
  const n = Number(v)
  return v === null || v === undefined || v === '' || isNaN(n) ? null : n
}

function haversineKm(a: GpsPoint, b: GpsPoint) {
  const R = 6371, rad = (x: number) => (x * Math.PI) / 180
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

// Built once — never rebuilt on state change (a new source would reload the WebView).
const TRACK_HTML = `<!DOCTYPE html>
<html><head>
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0">
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  html,body,#map{width:100%;height:100%}
</style></head>
<body><div id="map"></div>
<script>
  var map, riderM, shopM, homeM, line, dirSvc, lastRoute = 0, lastFrom = null, fitted = false;
  function pin(color, glyph) {
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="48" viewBox="0 0 40 48">' +
      '<path d="M20 47C20 47 3 29 3 18a17 17 0 0 1 34 0c0 11-17 29-17 29z" fill="' + color + '" stroke="white" stroke-width="2.5"/>' +
      '<text x="20" y="25" font-size="16" text-anchor="middle">' + glyph + '</text></svg>';
    return { url: 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg),
             scaledSize: new google.maps.Size(36, 43), anchor: new google.maps.Point(18, 43) };
  }
  function riderIcon() {
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 44 44">' +
      '<circle cx="22" cy="22" r="19" fill="#111827" stroke="white" stroke-width="3"/>' +
      '<text x="22" y="29" font-size="20" text-anchor="middle">\\uD83D\\uDEF5</text></svg>';
    return { url: 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg),
             scaledSize: new google.maps.Size(40, 40), anchor: new google.maps.Point(20, 20) };
  }
  // Smoothly move the rider marker to its new GPS position (instead of jumping).
  var glideId = null;
  function glideRider(to) {
    var from = riderM.getPosition();
    if (!from) { riderM.setPosition(to); return; }
    var fLat = from.lat(), fLng = from.lng(), t0 = Date.now(), dur = 1500;
    if (glideId) cancelAnimationFrame(glideId);
    (function step() {
      var k = Math.min(1, (Date.now() - t0) / dur);
      riderM.setPosition({ lat: fLat + (to.lat - fLat) * k, lng: fLng + (to.lng - fLng) * k });
      if (k < 1) glideId = requestAnimationFrame(step);
    })();
  }
  function initMap() {
    map = new google.maps.Map(document.getElementById('map'), {
      center: { lat: 12.9716, lng: 77.5946 }, zoom: 15,
      disableDefaultUI: true, gestureHandling: 'greedy', clickableIcons: false
    });
    dirSvc = new google.maps.DirectionsService();
    line = new google.maps.Polyline({ map: map, strokeColor: '#dc2626', strokeWeight: 5, strokeOpacity: 0.9 });
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'ready' }));
  }
  function send(o) { window.ReactNativeWebView.postMessage(JSON.stringify(o)); }

  // d = { rider:{lat,lng}|null, shop:{lat,lng}|null, home:{lat,lng}|null, toShop:bool }
  window.updateTrack = function (d) {
    if (!map) return;
    var pts = [];
    if (d.home) {
      if (!homeM) homeM = new google.maps.Marker({ map: map, icon: pin('#111827', '\\uD83C\\uDFE0'), zIndex: 3 });
      homeM.setPosition(d.home); pts.push(d.home);
    }
    if (d.shop) {
      if (!shopM) shopM = new google.maps.Marker({ map: map, icon: pin('#dc2626', '\\uD83C\\uDFEA'), zIndex: 2 });
      shopM.setPosition(d.shop); pts.push(d.shop);
    }
    if (d.rider) {
      if (!riderM) { riderM = new google.maps.Marker({ map: map, icon: riderIcon(), zIndex: 5 }); riderM.setPosition(d.rider); }
      else glideRider(d.rider);
      pts.push(d.rider);
    }
    if (!fitted && pts.length) {
      fitted = true;
      if (pts.length === 1) { map.setCenter(pts[0]); map.setZoom(16); }
      else {
        var b = new google.maps.LatLngBounds();
        pts.forEach(function (p) { b.extend(p); });
        map.fitBounds(b, 60);
      }
    }
    // Route: rider -> (shop if not picked up yet) -> home. Throttled.
    var from = d.rider || d.shop, to = d.toShop && d.shop ? d.shop : d.home;
    if (!from || !to) return;
    var now = Date.now();
    var moved = !lastFrom || Math.abs(from.lat - lastFrom.lat) + Math.abs(from.lng - lastFrom.lng) > 0.0003;
    if (!moved && now - lastRoute < 30000) return;
    lastRoute = now; lastFrom = from;
    dirSvc.route({ origin: from, destination: to, travelMode: 'DRIVING' }, function (res, st) {
      if (st === 'OK' && res.routes[0]) {
        line.setOptions({ strokeOpacity: 0.9, icons: null });
        line.setPath(res.routes[0].overview_path);
        var leg = res.routes[0].legs[0];
        send({ type: 'eta', seconds: leg.duration.value, meters: leg.distance.value });
      } else {
        line.setOptions({ strokeOpacity: 0, icons: [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 1, scale: 3 }, offset: '0', repeat: '14px' }] });
        line.setPath([from, to]);
        send({ type: 'eta', seconds: null, meters: null });
      }
    });
  };
  window.recenter = function () {
    var pts = [];
    [riderM, shopM, homeM].forEach(function (m) { if (m) pts.push(m.getPosition()); });
    if (!pts.length) return;
    var b = new google.maps.LatLngBounds();
    pts.forEach(function (p) { b.extend(p); });
    map.fitBounds(b, 60);
  };
</script>
<script src="https://maps.googleapis.com/maps/api/js?key=${GMAPS_KEY}&callback=initMap" async defer></script>
</body></html>`

function LiveTrackingCard({
  order, riderLoc,
}: {
  order: Order
  riderLoc: { lat: number; lng: number; updated_at: string } | null
}) {
  const webRef = useRef<WebView>(null)
  const [mapReady, setMapReady] = useState(false)
  const [eta, setEta] = useState<{ seconds: number | null; meters: number | null } | null>(null)

  const addr: any = typeof order.delivery_address === 'object' ? order.delivery_address : null
  const homeLat = toNum(addr?.lat), homeLng = toNum(addr?.lng)
  const shopLat = toNum(order.shop_lat), shopLng = toNum(order.shop_lng)
  const home = homeLat !== null && homeLng !== null ? { lat: homeLat, lng: homeLng } : null
  const shop = shopLat !== null && shopLng !== null ? { lat: shopLat, lng: shopLng } : null
  const toShop = order.status === 'assigned'   // rider still heading to the shop

  // Push positions into the map without reloading it.
  useEffect(() => {
    if (!mapReady) return
    const payload = { rider: riderLoc ? { lat: riderLoc.lat, lng: riderLoc.lng } : null, shop, home, toShop }
    webRef.current?.injectJavaScript(`window.updateTrack(${JSON.stringify(payload)}); true;`)
  }, [mapReady, riderLoc?.lat, riderLoc?.lng, toShop, shopLat, shopLng, homeLat, homeLng])

  // Before pickup the rider/shop still has to prepare + travel, so add a prep buffer.
  const prePickup = ['pending', 'confirmed', 'packed', 'assigned'].includes(order.status)
  const prepMins = order.status === 'pending' ? 15 : order.status === 'confirmed' ? 10 : order.status === 'packed' ? 5 : 3

  // ETA to the customer: Directions result, else straight-line estimate at ~20 km/h.
  let travelMins: number | null = null
  if (eta?.seconds != null) {
    travelMins = Math.max(1, Math.round(eta.seconds / 60))
  } else {
    const from = riderLoc ?? shop
    if (from && home) travelMins = Math.max(1, Math.round((haversineKm(from, home) / 20) * 60))
  }
  // While the rider is still heading to the shop, Directions measures rider->shop; add shop->home.
  let etaMins: number | null = travelMins
  if (etaMins !== null && toShop && shop && home) {
    etaMins += Math.max(1, Math.round((haversineKm(shop, home) / 20) * 60))
  }
  if (etaMins !== null && prePickup && !riderLoc) etaMins += prepMins
  const etaLabel = etaMins === null ? '—' : `${etaMins} min${etaMins === 1 ? '' : 's'}`

  const headline =
    order.status === 'pending'         ? 'Waiting for the shop to confirm'
    : order.status === 'confirmed'     ? 'Shop is preparing your order'
    : order.status === 'packed'        ? 'Order packed, finding a rider'
    : order.status === 'assigned'      ? 'Rider is heading to the shop'
    : order.status === 'picked_up'     ? 'Rider has picked up your order'
    :                                    'Your order is on the way'
  const sub = riderLoc
    ? 'Live location updating'
    : prePickup ? 'Estimated delivery time' : 'Waiting for the rider to start moving'

  const onMessage = (e: any) => {
    try {
      const m = JSON.parse(e.nativeEvent.data)
      if (m.type === 'ready') setMapReady(true)
      if (m.type === 'eta') setEta({ seconds: m.seconds, meters: m.meters })
    } catch {}
  }

  const itemCount = order.items?.reduce((s: number, i: any) => s + Number(i.quantity ?? 0), 0) ?? 0

  return (
    <View style={styles.trackCard}>
      <View style={styles.trackMapWrap}>
        <WebView
          ref={webRef}
          source={{ html: TRACK_HTML, baseUrl: 'https://isanthe.com' }}
          onMessage={onMessage}
          javaScriptEnabled
          domStorageEnabled
          originWhitelist={['*']}
          scrollEnabled={false}
          style={{ flex: 1 }}
        />
        {!mapReady && (
          <View style={styles.trackMapLoading}><ActivityIndicator color={RED} /></View>
        )}
        <TouchableOpacity
          style={styles.recenterBtn}
          onPress={() => webRef.current?.injectJavaScript('window.recenter(); true;')}
          activeOpacity={0.8}
        >
          <Ionicons name="locate" size={18} color="#111827" />
        </TouchableOpacity>
      </View>

      <View style={styles.trackInfoRow}>
        <View style={{ flex: 1, paddingRight: 12 }}>
          <Text style={styles.trackHeadline}>{headline}</Text>
          <Text style={styles.trackSub}>{sub}</Text>
        </View>
        <View style={styles.etaBadge}>
          <Text style={styles.etaBadgeLabel}>{order.status === 'picked_up' || order.status === 'out_for_delivery' ? 'ARRIVING IN' : 'DELIVERY IN'}</Text>
          <Text style={styles.etaBadgeValue}>{etaLabel}</Text>
        </View>
      </View>

      {order.rider_name && (
        <View style={styles.trackRiderRow}>
          <View style={styles.riderAvatar}>
            <Ionicons name="person" size={20} color="#fff" />
          </View>
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={styles.trackRiderName}>{order.rider_name}</Text>
            <Text style={styles.trackRiderRole}>Delivery Partner</Text>
          </View>
          {order.rider_phone && (
            <TouchableOpacity
              style={styles.riderCallBtn}
              onPress={() => Linking.openURL(`tel:${order.rider_phone}`)}
              activeOpacity={0.8}
            >
              <Ionicons name="call" size={18} color={RED} />
            </TouchableOpacity>
          )}
        </View>
      )}

      <View style={styles.trackSummaryRow}>
        <View style={styles.summaryIcon}><Ionicons name="bag-handle-outline" size={20} color={RED} /></View>
        <View style={{ flex: 1, marginLeft: 12 }}>
          <Text style={styles.trackRiderName}>{itemCount} item{itemCount === 1 ? '' : 's'}</Text>
          <Text style={styles.trackRiderRole} numberOfLines={1}>
            Delivering to: {formatAddress(order.delivery_address)}
          </Text>
        </View>
      </View>
    </View>
  )
}

// ─── Main Screen ─────────────────────────────────────────────────────────────
export default function OrderDetailScreen() {
  const route = useRoute<any>()
  const { orderId } = route.params as { orderId: string }
  const [order, setOrder]       = useState<Order | null>(null)
  const [loading, setLoading]   = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [cancelling, setCancelling] = useState(false)

  const [shopStars, setShopStars]       = useState(0)
  const [shopComment, setShopComment]   = useState('')
  const [riderStars, setRiderStars]     = useState(0)
  const [productStars, setProductStars] = useState<Record<string, number>>({})
  const [submittingRating, setSubmittingRating] = useState(false)

  // GPS tracking — current pin + full breadcrumb trail
  const [riderLoc,  setRiderLoc]  = useState<{ lat: number; lng: number; updated_at: string } | null>(null)
  const [, setRiderPath] = useState<GpsPoint[]>([])
  const socketRef = useRef<Socket | null>(null)

  const fetchOrder = async () => {
    try {
      const res = await orderApi.getById(orderId)
      setOrder(res.data.data)
    } catch {}
    finally { setLoading(false); setRefreshing(false) }
  }

  useFocusEffect(useCallback(() => {
    fetchOrder()
    const interval = setInterval(fetchOrder, 15000)
    return () => { clearInterval(interval) }
  }, [orderId]))

  // ── REST: seed the first known GPS position from Redis cache ─────────────
  const fetchCachedLocation = async (riderId: string) => {
    try {
      const token = await SecureStore.getItemAsync('customer_token')
      const res = await fetch(`${API_BASE}/riders/${riderId}/location`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      const json = await res.json()
      if (json.success && json.data) {
        const pt = json.data as { lat: number; lng: number; updated_at: string }
        setRiderLoc(pt)
        setRiderPath((prev) => prev.length === 0 ? [{ lat: pt.lat, lng: pt.lng }] : prev)
      }
    } catch {}
  }

  // ── Socket.IO: live location_update events ───────────────────────────────
  useEffect(() => {
    if (!order) return

    socketRef.current?.disconnect()
    socketRef.current = null

    if (LIVE_STATUSES.has(order.status) && order.rider_id) {
      fetchCachedLocation(order.rider_id)

      const socket = io(SOCKET_URL, { transports: ['websocket'], reconnection: true })
      socketRef.current = socket

      socket.emit('join_order', orderId)
      socket.on('location_update', (data: { lat: number; lng: number; timestamp: string }) => {
        const newPt = { lat: data.lat, lng: data.lng }
        setRiderLoc({ ...newPt, updated_at: data.timestamp })
        setRiderPath((prev) => {
          const last = prev[prev.length - 1]
          if (last && last.lat === newPt.lat && last.lng === newPt.lng) return prev
          return [...prev, newPt]
        })
      })
    } else {
      setRiderLoc(null)
      setRiderPath([])
    }

    return () => {
      socketRef.current?.disconnect()
      socketRef.current = null
    }
  }, [order?.status, order?.rider_id])

  const handleCancel = () => {
    Alert.alert('Cancel Order', 'Are you sure you want to cancel this order?', [
      { text: 'No', style: 'cancel' },
      {
        text: 'Yes, Cancel', style: 'destructive', onPress: async () => {
          setCancelling(true)
          try {
            await orderApi.cancel(orderId)
            fetchOrder()
          } catch (e: any) {
            Alert.alert('Error', e?.response?.data?.message || 'Could not cancel order')
          } finally { setCancelling(false) }
        }
      }
    ])
  }

  const handleSubmitRating = async () => {
    if (!order) return
    if (shopStars < 1) { Alert.alert('Rating required', 'Please rate the shop before submitting.'); return }
    setSubmittingRating(true)
    try {
      await orderApi.rate(order.id, {
        shop: { stars: shopStars, comment: shopComment.trim() || undefined },
        rider: order.rider_id && riderStars > 0 ? { stars: riderStars } : undefined,
        products: Object.entries(productStars)
          .filter(([, stars]) => stars > 0)
          .map(([product_id, stars]) => ({ product_id, stars })),
      })
      fetchOrder()
    } catch (e: any) {
      Alert.alert('Error', e?.response?.data?.message || 'Could not submit rating')
    } finally {
      setSubmittingRating(false)
    }
  }

  if (loading) return <View style={styles.center}><ActivityIndicator color={RED} /></View>
  if (!order)  return <View style={styles.center}><Text style={{ color: '#9ca3af' }}>Order not found</Text></View>

  const currentIdx  = STEPS.indexOf(order.status)
  const isCancelled = order.status === 'cancelled'
  const alreadyRated = !!order.ratings?.some((r: any) => r.type === 'shop')
  // Fallback order number to first 8 chars of UUID when DB trigger hadn't run
  const displayNum = order.order_number || order.id.slice(0, 8).toUpperCase()

  return (
    <ScrollView
      style={{ backgroundColor: '#f9fafb' }}
      contentContainerStyle={{ paddingBottom: 60 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchOrder() }} colors={[RED]} />}
    >
      {/* ── Status banner ─────────────────────────────────────────────── */}
      <View style={[styles.statusBanner, {
        backgroundColor: (STATUS_COLOR[order.status] ?? RED) + '15',
        borderColor: (STATUS_COLOR[order.status] ?? RED) + '40',
      }]}>
        <View>
          <Text style={[styles.statusText, { color: STATUS_COLOR[order.status] ?? RED }]}>
            {isCancelled ? '❌ Order Cancelled' : STEP_LABELS[order.status] ?? order.status}
          </Text>
          <Text style={styles.orderNum}>Order #{displayNum}</Text>
        </View>
        <Text style={[styles.statusEmoji]}>
          {isCancelled ? '❌' : order.status === 'delivered' ? '🎉' : order.status === 'out_for_delivery' ? '🛵' : '📋'}
        </Text>
      </View>

      {/* ── Live GPS tracking card ────────────────────────────────────── */}
      {!isCancelled && order.status !== 'delivered' && (
        <LiveTrackingCard order={order} riderLoc={riderLoc} />
      )}

      {/* ── Progress tracker ──────────────────────────────────────────── */}
      {!isCancelled && (
        <View style={styles.progressCard}>
          {STEPS.map((step, i) => {
            const done    = i <= currentIdx
            const current = i === currentIdx
            return (
              <View key={step} style={styles.progressStep}>
                <View style={styles.progressLeft}>
                  <View style={[
                    styles.progressDot,
                    done    ? { backgroundColor: RED }       : styles.progressDotPending,
                    current ? { borderWidth: 3, borderColor: '#fca5a5' } : {},
                  ]}>
                    {done && !current && <Ionicons name="checkmark" size={12} color="#fff" />}
                    {current && <View style={styles.progressDotInner} />}
                  </View>
                  {i < STEPS.length - 1 && (
                    <View style={[styles.progressLine, done && i < currentIdx ? { backgroundColor: RED } : styles.progressLinePending]} />
                  )}
                </View>
                <Text style={[styles.progressLabel, done ? styles.progressLabelDone : styles.progressLabelPending]}>
                  {STEP_LABELS[step]}
                </Text>
              </View>
            )
          })}
        </View>
      )}

      {/* ── Shop & delivery info ──────────────────────────────────────── */}
      <View style={styles.card}>
        <View style={styles.cardRow}>
          <Ionicons name="storefront-outline" size={16} color={RED} />
          <View style={{ marginLeft: 10, flex: 1 }}>
            <Text style={styles.cardLabel}>Shop</Text>
            <Text style={styles.cardValue}>{order.shop_name}</Text>
          </View>
          {order.shop_phone && (
            <TouchableOpacity
              style={styles.callBtn}
              onPress={() => Linking.openURL(`tel:${order.shop_phone}`)}
            >
              <Ionicons name="call" size={14} color="#fff" />
              <Text style={styles.callBtnText}>Call</Text>
            </TouchableOpacity>
          )}
        </View>
        <View style={[styles.cardRow, { marginTop: 12 }]}>
          <Ionicons name="location-outline" size={16} color={GREEN} />
          <View style={{ marginLeft: 10, flex: 1 }}>
            <Text style={styles.cardLabel}>Delivery Address</Text>
            <Text style={styles.cardValue}>{formatAddress(order.delivery_address)}</Text>
          </View>
        </View>
        {order.rider_name && (
          <View style={[styles.cardRow, { marginTop: 12 }]}>
            <Ionicons name="bicycle-outline" size={16} color="#6b7280" />
            <View style={{ marginLeft: 10, flex: 1 }}>
              <Text style={styles.cardLabel}>Rider</Text>
              <Text style={styles.cardValue}>{order.rider_name}</Text>
              {order.rider_phone && <Text style={styles.cardSub}>{order.rider_phone}</Text>}
            </View>
          </View>
        )}
      </View>

      {/* ── Items ────────────────────────────────────────────────────── */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Order Items</Text>
        {order.items?.map((item: any, i: number) => (
          <View key={i} style={styles.itemRow}>
            <Text style={styles.itemName}>{item.product_name} × {item.quantity}</Text>
            <Text style={styles.itemPrice}>₹{fmt(item.subtotal ?? item.total_price)}</Text>
          </View>
        ))}
        <View style={styles.divider} />
        <View style={styles.itemRow}>
          <Text style={styles.itemLabel}>Subtotal</Text>
          <Text style={styles.itemPrice}>
            ₹{fmt(order.items?.reduce((s: number, i: any) => s + Number(i.subtotal ?? i.total_price ?? 0), 0))}
          </Text>
        </View>
        <View style={styles.itemRow}>
          <Text style={styles.itemLabel}>Delivery fee</Text>
          <Text style={styles.itemPrice}>₹{fmt(order.delivery_fee)}</Text>
        </View>
        <View style={[styles.itemRow, { marginTop: 4 }]}>
          <Text style={styles.totalLabel}>Total</Text>
          <Text style={[styles.totalAmt, { color: RED }]}>₹{fmt(order.total_amount)}</Text>
        </View>
        <View style={styles.codBadge}>
          <Ionicons name="cash-outline" size={13} color="#16a34a" />
          <Text style={styles.codText}>Cash on Delivery</Text>
        </View>
      </View>

      {/* ── Rate your order ───────────────────────────────────────────── */}
      {order.status === 'delivered' && (
        <View style={styles.card}>
          {alreadyRated ? (
            <View style={{ alignItems: 'center', paddingVertical: 4 }}>
              <Ionicons name="checkmark-circle" size={28} color={GREEN} />
              <Text style={[styles.cardTitle, { marginTop: 6, marginBottom: 0 }]}>Thanks for rating your order!</Text>
            </View>
          ) : (
            <>
              <Text style={styles.cardTitle}>Rate Your Order</Text>
              <Text style={styles.cardLabel}>Shop</Text>
              <StarPicker value={shopStars} onChange={setShopStars} />
              <TextInput
                style={styles.commentInput}
                placeholder="Leave a comment (optional)"
                placeholderTextColor="#9ca3af"
                value={shopComment}
                onChangeText={setShopComment}
                multiline
              />
              {order.rider_id && order.rider_name && (
                <>
                  <Text style={[styles.cardLabel, { marginTop: 16 }]}>Rider — {order.rider_name}</Text>
                  <StarPicker value={riderStars} onChange={setRiderStars} />
                </>
              )}
              {order.items?.length > 0 && (
                <>
                  <Text style={[styles.cardLabel, { marginTop: 16, marginBottom: 8 }]}>Products</Text>
                  {order.items.map((item: any) => (
                    <View key={item.product_id} style={styles.productRatingRow}>
                      <Text style={[styles.itemName, { marginBottom: 4 }]}>{item.product_name}</Text>
                      <StarPicker
                        size={20}
                        value={productStars[item.product_id] || 0}
                        onChange={(n) => setProductStars((prev) => ({ ...prev, [item.product_id]: n }))}
                      />
                    </View>
                  ))}
                </>
              )}
              <TouchableOpacity style={styles.submitRatingBtn} onPress={handleSubmitRating} disabled={submittingRating}>
                {submittingRating
                  ? <ActivityIndicator color="#fff" />
                  : <Text style={styles.submitRatingBtnText}>Submit Rating</Text>
                }
              </TouchableOpacity>
            </>
          )}
        </View>
      )}

      {/* ── Cancel ───────────────────────────────────────────────────── */}
      {order.status === 'pending' && (
        <TouchableOpacity style={styles.cancelBtn} onPress={handleCancel} disabled={cancelling}>
          {cancelling
            ? <ActivityIndicator color="#ef4444" />
            : <Text style={styles.cancelBtnText}>Cancel Order</Text>
          }
        </TouchableOpacity>
      )}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },

  statusBanner:  { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', margin: 16, padding: 16, borderRadius: 16, borderWidth: 1 },
  statusText:    { fontSize: 16, fontWeight: '800', marginBottom: 2 },
  statusEmoji:   { fontSize: 32 },
  orderNum:      { fontSize: 13, fontWeight: '600', color: '#6b7280' },

  progressCard:        { backgroundColor: '#fff', marginHorizontal: 16, marginBottom: 12, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: '#f3f4f6' },
  progressStep:        { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 4 },
  progressLeft:        { alignItems: 'center', width: 28 },
  progressDot:         { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: '#e5e7eb' },
  progressDotPending:  { backgroundColor: '#e5e7eb' },
  progressDotInner:    { width: 8, height: 8, borderRadius: 4, backgroundColor: '#fff' },
  progressLine:        { width: 2, height: 24, marginTop: 2, backgroundColor: '#e5e7eb' },
  progressLinePending: { backgroundColor: '#e5e7eb' },
  progressLabel:       { fontSize: 13, marginLeft: 10, paddingTop: 3, paddingBottom: 20 },
  progressLabelDone:   { color: '#111', fontWeight: '600' },
  progressLabelPending:{ color: '#9ca3af' },

  card:      { backgroundColor: '#fff', marginHorizontal: 16, marginBottom: 12, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: '#f3f4f6' },
  cardRow:   { flexDirection: 'row', alignItems: 'flex-start' },
  cardLabel: { fontSize: 11, color: '#9ca3af', fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 2 },
  cardValue: { fontSize: 14, fontWeight: '600', color: '#111' },
  cardSub:   { fontSize: 12, color: '#6b7280', marginTop: 1 },
  cardTitle: { fontSize: 14, fontWeight: '700', color: '#374151', marginBottom: 12 },

  itemRow:   { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 5 },
  itemName:  { fontSize: 13, color: '#374151', flex: 1 },
  itemLabel: { fontSize: 13, color: '#6b7280', flex: 1 },
  itemPrice: { fontSize: 13, fontWeight: '600', color: '#111' },
  divider:   { height: 1, backgroundColor: '#f3f4f6', marginVertical: 8 },
  totalLabel:{ fontSize: 15, fontWeight: '800', color: '#111' },
  totalAmt:  { fontSize: 15, fontWeight: '800' },
  codBadge:  { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, backgroundColor: '#f0fdf4', padding: 8, borderRadius: 8 },
  codText:   { fontSize: 12, color: '#16a34a', fontWeight: '600' },

  callBtn:     { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#22c55e', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10 },
  callBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  cancelBtn:   { marginHorizontal: 16, marginTop: 4, padding: 16, borderRadius: 14, borderWidth: 1.5, borderColor: '#fecaca', alignItems: 'center' },
  cancelBtnText: { fontSize: 15, fontWeight: '700', color: '#ef4444' },

  commentInput:     { marginTop: 10, borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 10, padding: 10, fontSize: 13, color: '#111', minHeight: 44, textAlignVertical: 'top' },
  productRatingRow: { marginBottom: 12 },
  submitRatingBtn:  { marginTop: 18, backgroundColor: RED, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  submitRatingBtnText: { color: '#fff', fontSize: 15, fontWeight: '700' },

  // Live location card
  // Live tracking card
  trackCard:       { backgroundColor: '#fff', borderRadius: 20, marginHorizontal: 16, marginTop: 12, overflow: 'hidden', borderWidth: 1, borderColor: '#f0f0f0' },
  trackMapWrap:    { height: 230, backgroundColor: '#f3f4f6' },
  trackMapLoading: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f3f4f6' },
  recenterBtn:     { position: 'absolute', right: 10, bottom: 10, width: 38, height: 38, borderRadius: 19, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', elevation: 3, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 4, shadowOffset: { width: 0, height: 1 } },
  trackInfoRow:    { flexDirection: 'row', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: '#f3f4f6' },
  trackHeadline:   { fontSize: 18, fontWeight: '800', color: '#111827' },
  trackSub:        { fontSize: 12, color: '#6b7280', marginTop: 4 },
  etaBadge:        { backgroundColor: RED, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, alignItems: 'center', minWidth: 96 },
  etaBadgeLabel:   { color: 'rgba(255,255,255,0.85)', fontSize: 10, fontWeight: '700', letterSpacing: 0.5 },
  etaBadgeValue:   { color: '#fff', fontSize: 18, fontWeight: '800', marginTop: 2 },
  trackRiderRow:   { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#f3f4f6' },
  riderAvatar:     { width: 44, height: 44, borderRadius: 22, backgroundColor: '#111827', alignItems: 'center', justifyContent: 'center' },
  trackRiderName:  { fontSize: 15, fontWeight: '700', color: '#111827' },
  trackRiderRole:  { fontSize: 12, color: '#6b7280', marginTop: 2 },
  riderCallBtn:    { width: 42, height: 42, borderRadius: 21, backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca', alignItems: 'center', justifyContent: 'center' },
  trackSummaryRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14 },
  summaryIcon:     { width: 44, height: 44, borderRadius: 14, backgroundColor: '#fef2f2', alignItems: 'center', justifyContent: 'center' },
  locHeader:   { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  coordsRow:   { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 },
  coordsText:  { fontSize: 13, color: '#374151', fontWeight: '600', flex: 1, fontVariant: ['tabular-nums'] },
  locAge:      { fontSize: 11, color: '#9ca3af' },

  // GPS trail visualisation
  trailRow:    { marginBottom: 12 },
  trailViz:    { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 4 },
  trailDot:    { width: 6, height: 6, borderRadius: 3, backgroundColor: '#fca5a5' },
  trailDotActive: { backgroundColor: RED, width: 10, height: 10, borderRadius: 5 },
  trailLabel:  { fontSize: 11, color: '#9ca3af' },

  waitingRow:  { paddingVertical: 8 },
  waitingText: { fontSize: 13, color: '#9ca3af', textAlign: 'center' },

  openMapsBtn:     { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: RED, borderRadius: 10, paddingVertical: 11 },
  openMapsBtnText: { color: '#fff', fontSize: 13, fontWeight: '700' },
})
