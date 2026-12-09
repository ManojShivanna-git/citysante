/**
 * MapPickerScreen — WebView-based address picker
 * Uses Google Maps JavaScript API in a WebView (react-native-maps not compatible with RN 0.88 New Architecture)
 */

import { useRef, useState, useMemo } from 'react'
import {
  View, Text, StyleSheet, TouchableOpacity,
  ActivityIndicator, Platform, TextInput, FlatList,
  Keyboard, Alert,
} from 'react-native'
import { WebView } from 'react-native-webview'
import * as Location from 'expo-location'
import { useNavigation } from '@react-navigation/native'
import { Ionicons } from '@expo/vector-icons'
import { callMapPickCallback, type MapPickResult } from '../utils/mapPickCallback'
import { RED } from '../theme'

const GMAPS_KEY = 'AIzaSyA6Gm_6407ncfVIk7Z_rB_LIvEIkLhTN1g'

const DEFAULT_LAT = 12.9716
const DEFAULT_LNG = 77.5946

export default function MapPickerScreen() {
  const navigation = useNavigation()
  const webViewRef = useRef<WebView>(null)
  const geocodeTimer = useRef<any>(null)
  // Structured parts of the last geocoded address (street/city/state/pincode)
  const partsRef = useRef({ street: '', city: '', state: '', pincode: '' })

  const [lat, setLat]             = useState(DEFAULT_LAT)
  const [lng, setLng]             = useState(DEFAULT_LNG)
  const [address, setAddress]     = useState('')
  const [geocoding, setGeocoding] = useState(false)
  const [query, setQuery]         = useState('')
  const [suggestions, setSuggestions] = useState<any[]>([])
  const [loadingGPS, setLoadingGPS]   = useState(false)
  const [mapReady, setMapReady]       = useState(false)

  // Build the HTML once — never rebuild on state change (would reload the WebView and reset zoom)
  const mapHtml = useMemo(() => `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body, #map { width: 100%; height: 100%; }
    #pin {
      position: absolute; top: 50%; left: 50%;
      transform: translate(-50%, -100%);
      pointer-events: none; z-index: 10;
      display: flex; flex-direction: column; align-items: center;
    }
    #pin-head {
      width: 34px; height: 34px;
      background: #dc2626;
      border-radius: 50% 50% 50% 0;
      transform: rotate(-45deg);
      border: 3px solid white;
      box-shadow: 0 2px 8px rgba(0,0,0,0.35);
    }
    #pin-stem { width: 3px; height: 12px; background: #dc2626; margin-top: -1px; }
    #pin-shadow { width: 10px; height: 4px; background: rgba(0,0,0,0.2); border-radius: 50%; }
  </style>
</head>
<body>
  <div id="map"></div>
  <div id="pin">
    <div id="pin-head"></div>
    <div id="pin-stem"></div>
    <div id="pin-shadow"></div>
  </div>
  <script>
    var map;
    function initMap() {
      map = new google.maps.Map(document.getElementById('map'), {
        center: { lat: ${DEFAULT_LAT}, lng: ${DEFAULT_LNG} },
        zoom: 17,
        disableDefaultUI: true,
        zoomControl: true,
        gestureHandling: 'greedy',
      });
      var initialized = false;
      map.addListener('idle', function() {
        if (!initialized) {
          initialized = true;
          var c = map.getCenter();
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'ready', lat: c.lat(), lng: c.lng()
          }));
        }
      });
      map.addListener('dragend', function() {
        var c = map.getCenter();
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'move', lat: c.lat(), lng: c.lng()
        }));
      });
    }
    // Move center without touching zoom — user's zoom level is preserved
    window.moveToLocation = function(lat, lng) {
      map.setCenter({ lat: lat, lng: lng });
    };
  </script>
  <script src="https://maps.googleapis.com/maps/api/js?key=${GMAPS_KEY}&callback=initMap" async defer></script>
</body>
</html>`, [])  // empty deps — built once, never rebuilt

  // Reverse geocode from RN side using REST API
  const reverseGeocode = async (latitude: number, longitude: number) => {
    setGeocoding(true)
    try {
      const res = await fetch(
        `https://maps.googleapis.com/maps/api/geocode/json?latlng=${latitude},${longitude}&key=${GMAPS_KEY}&language=en`
      )
      const data = await res.json()
      if (data.results?.[0]) {
        const r0 = data.results[0]
        const comp = (type: string) =>
          (r0.address_components || []).find((c: any) => c.types?.includes(type))?.long_name || ''
        const city    = comp('locality') || comp('administrative_area_level_2')
        const state   = comp('administrative_area_level_1')
        const pincode = comp('postal_code')
        // street = formatted address minus the trailing city / state / pincode / country parts
        const street = String(r0.formatted_address)
          .split(', ')
          .filter((part: string) => part && part !== city && part !== 'India' &&
                  !(state && part.startsWith(state)) && !(pincode && part.includes(pincode)))
          .join(', ')
        partsRef.current = { street: street || r0.formatted_address, city, state, pincode }
        setAddress(r0.formatted_address)
      } else {
        partsRef.current = { street: '', city: '', state: '', pincode: '' }
      setAddress(`${latitude.toFixed(5)}, ${longitude.toFixed(5)}`)
      }
    } catch {
      partsRef.current = { street: '', city: '', state: '', pincode: '' }
      setAddress(`${latitude.toFixed(5)}, ${longitude.toFixed(5)}`)
    } finally {
      setGeocoding(false)
    }
  }

  // Handle messages from WebView
  const onMessage = (event: any) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data)
      if (msg.type === 'ready') {
        setMapReady(true)
        reverseGeocode(msg.lat ?? lat, msg.lng ?? lng)
      }
      if (msg.type === 'move') {
        setLat(msg.lat)
        setLng(msg.lng)
        setAddress('')
        setGeocoding(true)
        clearTimeout(geocodeTimer.current)
        geocodeTimer.current = setTimeout(() => {
          reverseGeocode(msg.lat, msg.lng)
        }, 600)
      }
    } catch {}
  }

  // Move map to a location
  const moveTo = (latitude: number, longitude: number) => {
    webViewRef.current?.injectJavaScript(
      `window.moveToLocation(${latitude}, ${longitude}); true;`
    )
  }

  // Use GPS location
  const useMyLocation = async () => {
    setLoadingGPS(true)
    try {
      const { status } = await Location.requestForegroundPermissionsAsync()
      if (status !== 'granted') {
        Alert.alert('Permission denied', 'Location permission is required.')
        return
      }
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Highest })
      const { latitude, longitude } = loc.coords
      setLat(latitude)
      setLng(longitude)
      moveTo(latitude, longitude)
      // Geocode immediately — don't wait for dragend (programmatic move won't fire it)
      setAddress('')
      setGeocoding(true)
      clearTimeout(geocodeTimer.current)
      reverseGeocode(latitude, longitude)
    } catch {
      Alert.alert('Error', 'Could not get your location.')
    } finally {
      setLoadingGPS(false)
    }
  }

  // Google Places Autocomplete
  const searchPlaces = async (text: string) => {
    setQuery(text)
    if (text.length < 3) { setSuggestions([]); return }
    try {
      const res = await fetch(
        `https://maps.googleapis.com/maps/api/place/autocomplete/json?input=${encodeURIComponent(text)}&key=${GMAPS_KEY}&components=country:in`
      )
      const data = await res.json()
      setSuggestions(data.predictions || [])
    } catch {}
  }

  const selectPlace = async (place: any) => {
    setSuggestions([])
    setQuery(place.description)
    Keyboard.dismiss()
    try {
      const res = await fetch(
        `https://maps.googleapis.com/maps/api/place/details/json?place_id=${place.place_id}&fields=geometry&key=${GMAPS_KEY}`
      )
      const data = await res.json()
      const loc = data.result?.geometry?.location
      if (loc) {
        setLat(loc.lat)
        setLng(loc.lng)
        moveTo(loc.lat, loc.lng)
        setQuery('')
        // Geocode after search selection (gives street/city/state/pincode)
        setAddress(place.description)
        setGeocoding(true)
        reverseGeocode(loc.lat, loc.lng)
      }
    } catch {}
  }

  const confirmLocation = () => {
    if (!address) { Alert.alert('Select a location first'); return }
    callMapPickCallback({ address, lat, lng, ...partsRef.current })
    navigation.goBack()
  }

  return (
    <View style={styles.container}>
      {/* Search bar */}
      <View style={styles.searchBar}>
        <Ionicons name="search" size={18} color="#666" style={{ marginRight: 8 }} />
        <TextInput
          style={styles.searchInput}
          placeholder="Search for an area or landmark..."
          value={query}
          onChangeText={searchPlaces}
          placeholderTextColor="#999"
        />
        {query.length > 0 && (
          <TouchableOpacity onPress={() => { setQuery(''); setSuggestions([]) }}>
            <Ionicons name="close-circle" size={18} color="#999" />
          </TouchableOpacity>
        )}
      </View>

      {/* Suggestions */}
      {suggestions.length > 0 && (
        <View style={styles.suggestions}>
          <FlatList
            data={suggestions}
            keyExtractor={(item) => item.place_id}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => (
              <TouchableOpacity style={styles.suggestionItem} onPress={() => selectPlace(item)}>
                <Ionicons name="location-outline" size={16} color="#666" style={{ marginRight: 8 }} />
                <Text style={styles.suggestionText} numberOfLines={2}>{item.description}</Text>
              </TouchableOpacity>
            )}
          />
        </View>
      )}

      {/* Map */}
      <View style={styles.mapContainer}>
        <WebView
          ref={webViewRef}
          source={{ html: mapHtml, baseUrl: 'https://isanthe.com' }}
          onMessage={onMessage}
          javaScriptEnabled
          domStorageEnabled
          originWhitelist={['*']}
          mixedContentMode="always"
          allowUniversalAccessFromFileURLs
          allowFileAccessFromFileURLs
          style={styles.map}
        />
        {!mapReady && (
          <View style={styles.mapLoading}>
            <ActivityIndicator size="large" color={RED} />
          </View>
        )}
      </View>

      {/* Bottom panel */}
      <View style={styles.bottom}>
        <TouchableOpacity style={styles.gpsBtn} onPress={useMyLocation} disabled={loadingGPS}>
          {loadingGPS
            ? <ActivityIndicator size="small" color={RED} />
            : <Ionicons name="locate" size={20} color={RED} />
          }
          <Text style={styles.gpsBtnText}>Use my location</Text>
        </TouchableOpacity>

        {geocoding ? (
          <View style={styles.addressRow}>
            <ActivityIndicator size="small" color={RED} style={{ marginRight: 8 }} />
            <Text style={styles.hint}>Finding address…</Text>
          </View>
        ) : address ? (
          <View style={styles.addressRow}>
            <Ionicons name="location" size={16} color={RED} style={{ marginTop: 2 }} />
            <Text style={styles.addressText} numberOfLines={2}>{address}</Text>
          </View>
        ) : (
          <Text style={styles.hint}>Drag the map to pick a location</Text>
        )}

        <TouchableOpacity
          style={[styles.confirmBtn, (!address || geocoding) && styles.confirmBtnDisabled]}
          onPress={confirmLocation}
          disabled={!address || geocoding}
        >
          <Text style={styles.confirmBtnText}>Confirm Location</Text>
        </TouchableOpacity>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container:          { flex: 1, backgroundColor: '#fff' },
  searchBar:          { flexDirection: 'row', alignItems: 'center', margin: 12, paddingHorizontal: 12, paddingVertical: Platform.OS === 'ios' ? 10 : 6, backgroundColor: '#f5f5f5', borderRadius: 10 },
  searchInput:        { flex: 1, fontSize: 14, color: '#333' },
  suggestions:        { position: 'absolute', top: 60, left: 12, right: 12, backgroundColor: '#fff', borderRadius: 10, elevation: 4, shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, zIndex: 100, maxHeight: 220 },
  suggestionItem:     { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#f0f0f0' },
  suggestionText:     { flex: 1, fontSize: 13, color: '#333' },
  mapContainer:       { flex: 1 },
  map:                { flex: 1 },
  mapLoading:         { ...StyleSheet.absoluteFillObject, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f9f9f9' },
  bottom:             { backgroundColor: '#fff', padding: 16, paddingBottom: Platform.OS === 'ios' ? 32 : 16, borderTopWidth: 1, borderTopColor: '#f0f0f0' },
  gpsBtn:             { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  gpsBtnText:         { marginLeft: 8, fontSize: 14, color: RED, fontWeight: '500' },
  addressRow:         { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 12 },
  addressText:        { flex: 1, marginLeft: 6, fontSize: 13, color: '#333' },
  hint:               { fontSize: 13, color: '#999', marginBottom: 12, textAlign: 'center' },
  confirmBtn:         { backgroundColor: RED, borderRadius: 10, paddingVertical: 14, alignItems: 'center' },
  confirmBtnDisabled: { backgroundColor: '#ccc' },
  confirmBtnText:     { color: '#fff', fontWeight: '700', fontSize: 15 },
})
