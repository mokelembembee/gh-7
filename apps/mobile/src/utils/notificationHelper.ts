// import * as Notifications from 'expo-notifications';

// // Konfigurasi handler notifikasi saat aplikasi foreground
// Notifications.setNotificationHandler({
//   handleNotification: async () => ({
//     shouldShowAlert: true,
//     shouldPlaySound: true,
//     shouldSetBadge: false,
//     shouldShowBanner: true, 
//     shouldShowList: true,
//   }),
// });

// // Fungsi untuk meminta izin notifikasi
// export const requestNotificationPermission = async () => {
//   const { status } = await Notifications.requestPermissionsAsync();
//   if (status !== 'granted') {
//     alert('Izin notifikasi ditolak!');
//     return false;
//   }
//   return true;
// };

// // Fungsi untuk memicu notifikasi instan
// export const triggerLocalNotification = async (title: string, body: string) => {
//   await Notifications.scheduleNotificationAsync({
//     content: {
//       title: title,
//       body: body,
//     },
//     trigger: null, 
//   });
// };