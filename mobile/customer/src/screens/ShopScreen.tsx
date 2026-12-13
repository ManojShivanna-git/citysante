import { useCallback, useState, useEffect } from 'react'
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet,
  ActivityIndicator, Image, Modal, Linking, Pressable,
} from 'react-native'
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { Ionicons } from '@expo/vector-icons'
import { productApi, shopApi, getImageUrl } from '../api/api'
import { useCartStore } from '../store/cartStore'
import type { Shop, ShopProduct } from '../types'
import type { RootStackParamList } from '../navigation'
import { RED } from '../theme'
type Nav = NativeStackNavigationProp<RootStackParamList>

function isRealImage(url: string | null | undefined): boolean {
  if (!url) return false
  if (url.includes('/avatar') || url.includes('l_text') || url.includes('placeholder')) return false
  if (url.includes('res.cloudinary.com') && !/\.(jpg|jpeg|png|webp|gif|svg)(\?|$)/i.test(url)) return false
  return true
}

export default function ShopScreen() {
  const navigation = useNavigation<Nav>()
  const route = useRoute<any>()
  const { shopId, shopName } = route.params as { shopId: string; shopName: string }

  const { addItem, updateQty, getItemQty } = useCartStore()
  const shopCart = useCartStore((s) => s.getShopCart(shopId))
  const shopTotal = useCartStore((s) => s.shopTotal(shopId))

  const [shop, setShop]           = useState<Shop | null>(null)
  const [products, setProducts]   = useState<ShopProduct[]>([])
  const [categories, setCategories] = useState<string[]>([])
  const [activeCat, setActiveCat] = useState<string>('All')
  const [loading, setLoading]     = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [galleryImgs, setGalleryImgs] = useState<{ id: string; image_url: string }[]>([])
  const [lightboxUri, setLightboxUri] = useState<string | null>(null)

  const loadShop = useCallback(async () => {
    setLoading(true)
    setLoadError(false)
    try {
      const [shopRes, prodRes] = await Promise.all([
        shopApi.getById(shopId),
        productApi.getShopProducts(shopId),
      ])
      setShop(shopRes.data.data)
      const prods: ShopProduct[] = prodRes.data.data || []
      setProducts(prods)
      const cats = ['All', ...Array.from(new Set(prods.map((p) => p.category_name).filter(Boolean)))]
      setCategories(cats)
    } catch {
      setLoadError(true)
    } finally { setLoading(false) }
  }, [shopId])

  useFocusEffect(useCallback(() => {
    navigation.setOptions({ title: shopName })
    loadShop()
  }, [shopId, loadShop]))

  useEffect(() => {
    shopApi.getShopImages(shopId)
      .then((r: any) => setGalleryImgs(r.data.data || []))
      .catch(() => {})
  }, [shopId])

  const openDirections = () => {
    if (!shop) return
    const query = encodeURIComponent(shop.address || shop.name)
    const url = `https://www.google.com/maps/search/?api=1&query=${query}`
    Linking.openURL(url)
  }

  // Backend returns sp.id as the shop_product id
  const getSpId = (p: ShopProduct) => p.shop_product_id || (p as any).id
  const getQty  = (p: ShopProduct) => getItemQty(shopId, getSpId(p))

  const handleAdd = (p: ShopProduct) => {
    addItem({
      shop_product_id: getSpId(p),
      product_id: p.product_id,
      name: p.name,
      price: p.price,
      discount_price: p.discount_price,
      unit: p.unit,
      unit_value: p.unit_value,
      quantity: 1,
      shop_id: shopId,
      shop_name: shopName,
      image_url: p.image_url,
    })
  }

  const filtered = activeCat === 'All' ? products : products.filter((p) => p.category_name === activeCat)

  const coverUri = getImageUrl(shop?.cover_url)
  const logoUri  = getImageUrl(shop?.logo_url)

  return (
    <View style={{ flex: 1, backgroundColor: '#f9fafb' }}>

      {/* ── Lightbox ── */}
      <Modal visible={!!lightboxUri} transparent animationType="fade" onRequestClose={() => setLightboxUri(null)}>
        <Pressable style={styles.lightboxOverlay} onPress={() => setLightboxUri(null)}>
          {lightboxUri && (
            <Image source={{ uri: lightboxUri }} style={styles.lightboxImg} resizeMode="contain" />
          )}
          <TouchableOpacity style={styles.lightboxClose} onPress={() => setLightboxUri(null)}>
            <Ionicons name="close" size={24} color="#fff" />
          </TouchableOpacity>
        </Pressable>
      </Modal>

      {/* ── Shop header ── */}
      <View style={styles.shopHeader}>
        {/* Cover — tappable */}
        <TouchableOpacity
          activeOpacity={0.9}
          style={styles.coverBox}
          onPress={() => coverUri && setLightboxUri(coverUri)}
        >
          {coverUri
            ? <Image source={{ uri: coverUri }} style={styles.absoluteFill} resizeMode="cover" />
            : <View style={[styles.absoluteFill, { backgroundColor: RED }]} />
          }
          <View style={styles.coverOverlay} />
          {coverUri && (
            <View style={styles.coverHint}>
              <Ionicons name="expand-outline" size={12} color="#fff" />
              <Text style={styles.coverHintText}>Tap to view</Text>
            </View>
          )}
        </TouchableOpacity>

        {/* Logo — tappable */}
        <View style={styles.logoWrapper}>
          <TouchableOpacity
            style={styles.logoBox}
            onPress={() => logoUri && setLightboxUri(logoUri)}
            activeOpacity={logoUri ? 0.8 : 1}
          >
            {logoUri
              ? <Image source={{ uri: logoUri }} style={styles.logoImg} resizeMode="cover" />
              : <Text style={styles.logoLetter}>{shopName.charAt(0)}</Text>
            }
          </TouchableOpacity>
        </View>

        {/* Info */}
        <View style={styles.shopInfo}>
          <Text style={styles.shopInfoName}>{shopName}</Text>
          {shop && (
            <>
              <View style={styles.shopInfoMeta}>
                <Ionicons name="star" size={12} color="#f59e0b" />
                <Text style={styles.shopInfoMetaText}>
                  {shop.rating ? parseFloat(String(shop.rating)).toFixed(1) : '—'}
                </Text>
                <Text style={styles.shopInfoDot}>·</Text>
                <Ionicons name="time-outline" size={12} color="#9ca3af" />
                <Text style={styles.shopInfoMetaText}>{shop.delivery_time_min}–{shop.delivery_time_max} min</Text>
                <Text style={styles.shopInfoDot}>·</Text>
                <View style={[styles.openPill, { backgroundColor: shop.is_open ? '#dcfce7' : '#f3f4f6' }]}>
                  <Text style={[styles.openPillText, { color: shop.is_open ? '#16a34a' : '#9ca3af' }]}>
                    {shop.is_open ? 'Open' : 'Closed'}
                  </Text>
                </View>
              </View>
              {/* Directions */}
              {shop.address && (
                <TouchableOpacity style={styles.directionsBtn} onPress={openDirections}>
                  <Ionicons name="navigate-outline" size={12} color={RED} />
                  <Text style={styles.directionsBtnText} numberOfLines={1}>{shop.address}</Text>
                </TouchableOpacity>
              )}
            </>
          )}
        </View>

        {/* Gallery strip */}
        {galleryImgs.length > 0 && (
          <View style={styles.gallerySection}>
            <Text style={styles.gallerySectionTitle}>Photos ({galleryImgs.length})</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}>
              {galleryImgs.map((img) => {
                const uri = getImageUrl(img.image_url)
                return (
                  <TouchableOpacity key={img.id} onPress={() => uri && setLightboxUri(uri)} activeOpacity={0.85}>
                    <Image source={{ uri: uri || '' }} style={styles.galleryThumb} resizeMode="cover" />
                  </TouchableOpacity>
                )
              })}
            </ScrollView>
          </View>
        )}
      </View>

      {/* Category filter */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.catBar} contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}>
        {categories.map((c) => (
          <TouchableOpacity
            key={c}
            style={[styles.catChip, activeCat === c && styles.catChipActive]}
            onPress={() => setActiveCat(c)}
          >
            <Text style={[styles.catChipText, activeCat === c && styles.catChipTextActive]}>{c}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {loading ? (
        <View style={styles.center}><ActivityIndicator color={RED} /></View>
      ) : loadError ? (
        <View style={styles.center}>
          <Text style={styles.emptyText}>Couldn't load products. Check your connection.</Text>
          <TouchableOpacity
            onPress={loadShop}
            style={{ marginTop: 14, backgroundColor: RED, paddingHorizontal: 22, paddingVertical: 10, borderRadius: 10 }}
          >
            <Text style={{ color: '#fff', fontWeight: '700' }}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 100 }}>
          {filtered.length === 0 ? (
            <View style={styles.center}>
              <Text style={styles.emptyText}>No products in this category</Text>
            </View>
          ) : (
            filtered.map((p) => {
              const qty = getQty(p)
              const effectivePrice = p.discount_price ?? p.price
              return (
                <View key={getSpId(p)} style={[styles.productCard, !p.is_available && styles.productCardOos]}>
                  {p.image_url ? (
                    <Image source={{ uri: getImageUrl(p.image_url) }} style={styles.thumb} />
                  ) : (
                    <View style={[styles.thumb, styles.thumbPlaceholder]} />
                  )}
                  <View style={{ flex: 1 }}>
                    <Text style={styles.productName}>{p.name}</Text>
                    {p.brand ? <Text style={styles.productBrand}>{p.brand}</Text> : null}
                    <Text style={styles.productUnit}>{p.unit_value} {p.unit}</Text>
                    <View style={styles.priceRow}>
                      <Text style={styles.price}>₹{effectivePrice}</Text>
                      {p.discount_price && <Text style={styles.mrp}>₹{p.price}</Text>}
                    </View>
                    {!p.is_available && <Text style={styles.oosText}>Out of stock</Text>}
                  </View>

                  {p.is_available ? (
                    qty === 0 ? (
                      <TouchableOpacity style={styles.addBtn} onPress={() => handleAdd(p)}>
                        <Text style={styles.addBtnText}>ADD</Text>
                      </TouchableOpacity>
                    ) : (
                      <View style={styles.qtyControl}>
                        <TouchableOpacity style={styles.qtyBtn} onPress={() => updateQty(shopId, getSpId(p), qty - 1)}>
                          <Ionicons name="remove" size={16} color={RED} />
                        </TouchableOpacity>
                        <Text style={styles.qtyText}>{qty}</Text>
                        <TouchableOpacity style={styles.qtyBtn} onPress={() => updateQty(shopId, getSpId(p), qty + 1)}>
                          <Ionicons name="add" size={16} color={RED} />
                        </TouchableOpacity>
                      </View>
                    )
                  ) : (
                    <View style={styles.addBtnDisabled}>
                      <Text style={styles.addBtnDisabledText}>N/A</Text>
                    </View>
                  )}
                </View>
              )
            })
          )}
        </ScrollView>
      )}

      {/* Cart bar */}
      {shopCart && shopCart.items.length > 0 && (
        <View style={styles.cartBarWrap}>
          <TouchableOpacity
            style={styles.cartBar}
            onPress={() => navigation.navigate('Cart')}
          >
            <View style={styles.cartBarLeft}>
              <View style={styles.cartBarCount}>
                <Text style={styles.cartBarCountText}>{shopCart.items.reduce((s, i) => s + i.quantity, 0)}</Text>
              </View>
              <Text style={styles.cartBarLabel}>View Cart · {shopName}</Text>
            </View>
            <Text style={styles.cartBarTotal}>₹{shopTotal.toFixed(0)}</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  // ── Lightbox ──────────────────────────────────────────────────────────────
  lightboxOverlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.92)',
    alignItems: 'center', justifyContent: 'center',
  },
  lightboxImg: { width: '100%', height: '80%' },
  lightboxClose: {
    position: 'absolute', top: 52, right: 20,
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center', justifyContent: 'center',
  },

  // ── Shop header ──────────────────────────────────────────────────────────
  shopHeader: { backgroundColor: '#fff', marginBottom: 4 },
  coverBox: { height: 130, overflow: 'hidden', position: 'relative' },
  absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  coverOverlay: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.2)',
  },
  coverHint: {
    position: 'absolute', bottom: 8, right: 10,
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: 'rgba(0,0,0,0.5)', borderRadius: 8,
    paddingHorizontal: 8, paddingVertical: 3,
  },
  coverHintText: { color: '#fff', fontSize: 10, fontWeight: '600' },
  logoWrapper: { paddingHorizontal: 16, marginTop: -28 },
  logoBox: {
    width: 56, height: 56, borderRadius: 16,
    backgroundColor: '#fff1f2', borderWidth: 3, borderColor: '#fff',
    alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 6, elevation: 4,
  },
  logoImg:    { width: 56, height: 56 },
  logoLetter: { fontSize: 22, fontWeight: '800', color: RED },
  shopInfo:   { paddingHorizontal: 16, paddingTop: 6, paddingBottom: 12 },
  shopInfoName: { fontSize: 18, fontWeight: '800', color: '#111', marginBottom: 4 },
  shopInfoMeta: { flexDirection: 'row', alignItems: 'center', gap: 4, flexWrap: 'wrap' },
  shopInfoMetaText: { fontSize: 12, color: '#6b7280' },
  shopInfoDot: { color: '#d1d5db', fontSize: 12 },
  openPill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8 },
  openPillText: { fontSize: 11, fontWeight: '700' },
  directionsBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 6,
    borderWidth: 1, borderColor: '#fee2e2', borderRadius: 8,
    paddingHorizontal: 10, paddingVertical: 5, alignSelf: 'flex-start',
  },
  directionsBtnText: { fontSize: 11, color: RED, fontWeight: '600', maxWidth: 220 },

  // ── Gallery ───────────────────────────────────────────────────────────────
  gallerySection: { borderTopWidth: 1, borderTopColor: '#f3f4f6', paddingTop: 12, paddingBottom: 12 },
  gallerySectionTitle: { fontSize: 13, fontWeight: '700', color: '#374151', paddingHorizontal: 16, marginBottom: 8 },
  galleryThumb: { width: 80, height: 80, borderRadius: 12 },

  catBar:          { backgroundColor: '#fff', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#f3f4f6', maxHeight: 54 },
  catChip:         { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 20, backgroundColor: '#f3f4f6' },
  catChipActive:   { backgroundColor: RED },
  catChipText:     { fontSize: 13, fontWeight: '600', color: '#6b7280' },
  catChipTextActive: { color: '#fff' },

  center:    { padding: 40, alignItems: 'center' },
  emptyText: { fontSize: 14, color: '#9ca3af' },

  productCard:     { backgroundColor: '#fff', borderRadius: 14, padding: 14, marginBottom: 10, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#f3f4f6' },
  thumb:           { width: 48, height: 48, borderRadius: 10, marginRight: 12, backgroundColor: '#f9fafb' },
  thumbPlaceholder:{ backgroundColor: '#f3f4f6' },
  productCardOos:  { opacity: 0.6 },
  productName:     { fontSize: 15, fontWeight: '700', color: '#111', marginBottom: 2 },
  productBrand:    { fontSize: 12, color: '#9ca3af', marginBottom: 2 },
  productUnit:     { fontSize: 12, color: '#6b7280', marginBottom: 6 },
  priceRow:        { flexDirection: 'row', alignItems: 'center', gap: 6 },
  price:           { fontSize: 15, fontWeight: '800', color: '#111' },
  mrp:             { fontSize: 12, color: '#9ca3af', textDecorationLine: 'line-through' },
  oosText:         { fontSize: 11, color: '#ef4444', fontWeight: '600', marginTop: 4 },

  addBtn:          { borderWidth: 1.5, borderColor: RED, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 8 },
  addBtnText:      { color: RED, fontWeight: '800', fontSize: 13 },
  addBtnDisabled:  { borderWidth: 1.5, borderColor: '#e5e7eb', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8 },
  addBtnDisabledText: { color: '#d1d5db', fontWeight: '700', fontSize: 12 },
  qtyControl:      { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderColor: RED, borderRadius: 10, overflow: 'hidden' },
  qtyBtn:          { paddingHorizontal: 10, paddingVertical: 8 },
  qtyText:         { fontSize: 14, fontWeight: '800', color: '#111', paddingHorizontal: 6, minWidth: 24, textAlign: 'center' },

  cartBarWrap:      { position: 'absolute', bottom: 16, left: 16, right: 16, elevation: 4 },
  cartBar:          { backgroundColor: RED, borderRadius: 16, padding: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cartBarLeft:      { flexDirection: 'row', alignItems: 'center', gap: 10 },
  cartBarCount:     { width: 28, height: 28, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.25)', alignItems: 'center', justifyContent: 'center' },
  cartBarCountText: { color: '#fff', fontWeight: '800', fontSize: 13 },
  cartBarLabel:     { color: '#fff', fontWeight: '700', fontSize: 14 },
  cartBarTotal:     { color: '#fff', fontWeight: '800', fontSize: 16 },
})
