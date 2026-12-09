import { useEffect, useRef } from 'react'
import { StatusBar } from 'expo-status-bar'
import * as Notifications from 'expo-notifications'
import { createNavigationContainerRef } from '@react-navigation/native'
import { authApi } from './src/api/api'
import { useAuthStore } from './src/store/authStore'
import {
  registerForPushNotifications,
  createNotificationChannels,
  dismissAllNotifications,
} from './src/utils/notifications'
import Navigation from './src/navigation'
import type { RootStackParamList } from './src/navigation'

export const navigationRef = createNavigationContainerRef<RootStackParamList>()

function navigateTo(screen: keyof RootStackParamList, params?: any) {
  if (navigationRef.isReady()) {
    navigationRef.navigate(screen as any, params)
  }
}

export default function App() {
  const { loadToken, logout, isAuthenticated } = useAuthStore()
  const notifReceivedRef = useRef<Notifications.EventSubscription | null>(null)
  const notifTapRef      = useRef<Notifications.EventSubscription | null>(null)

  useEffect(() => {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true, shouldShowBanner: true,
        shouldShowList: true, shouldPlaySound: true, shouldSetBadge: true,
      }),
    })
    setTimeout(() => { createNotificationChannels() }, 1000)

    const init = async () => {
      const token = await loadToken()
      if (!token) return
      try {
        const res = await authApi.me()
        const user = res.data.data
        if (user.role !== 'customer') { await logout(); return }
        useAuthStore.setState({ user, isAuthenticated: true })
      } catch { await logout() }
    }
    init()
  }, [])

  useEffect(() => {
    if (!isAuthenticated) return
    registerForPushNotifications()
    notifReceivedRef.current = Notifications.addNotificationReceivedListener(() => {})
    notifTapRef.current = Notifications.addNotificationResponseReceivedListener((response) => {
      handleNotificationTap(response.notification.request.content.data)
    })
    Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) setTimeout(() => handleNotificationTap(response.notification.request.content.data), 500)
    })
    return () => { notifReceivedRef.current?.remove(); notifTapRef.current?.remove() }
  }, [isAuthenticated])

  return (
    <>
      <StatusBar style="light" />
      <Navigation navigationRef={navigationRef} />
    </>
  )
}

function handleNotificationTap(data: any) {
  if (!data) return
  if (data.order_id) {
    navigateTo('OrderDetail', { orderId: data.order_id })
    dismissAllNotifications()
  }
}
