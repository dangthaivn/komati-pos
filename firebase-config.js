/* KOMATI — cấu hình Firebase.
 * HƯỚNG DẪN NỐI FIREBASE (làm 1 lần, khoảng 10 phút):
 * 1. Vào https://console.firebase.google.com → Add project → đặt tên "komati" → Create.
 * 2. Trong project: Build → Authentication → Sign-in method → bật Email/Password.
 * 3. Build → Firestore Database → Create database → Start in production mode → chọn vị trí asia-southeast1 (Singapore).
 * 4. Project settings (bánh răng) → Your apps → Web app (</>) → đặt tên "komati-web" → Register.
 * 5. Copy đoạn firebaseConfig hiện ra và dán vào đây, thay các giá trị PASTE_* bên dưới.
 * 6. Tạo tài khoản admin trên Firebase Auth: Authentication → Users → Add user
 *    email: admin@komati.local — mật khẩu: 123456 (đổi sau khi đăng nhập lần đầu).
 * 7. Firestore Rules (mục Rules): dán nội dung file firestore.rules đi kèm, rồi Publish.
 * 8. Deploy lại app. Từ lúc này dữ liệu sẽ lưu trên Firestore thay vì localStorage.
 * CHƯA CÓ CẤU HÌNH: app vẫn chạy đầy đủ ở chế độ demo (dữ liệu lưu trên máy đang dùng).
 */
var KOMATI_FIREBASE_CONFIG = {
  apiKey: "AIzaSyBSM_pldA1f53xpvNhQse0ClCr9q5GsxjM",
  authDomain: "komati-31dc0.firebaseapp.com",
  projectId: "komati-31dc0",
  storageBucket: "komati-31dc0.firebasestorage.app",
  messagingSenderId: "689398001004",
  appId: "1:689398001004:web:f17a15dfd580c4294d1749",
};
// Khóa VAPID công khai cho Web Push (Firebase Console → Project settings →
// Cloud Messaging → Web Push certificates). Khóa này là công khai, để trong
// code như apiKey ở trên. LƯU Ý: file này còn được service worker nạp qua
// importScripts nên phải dùng var (không dùng window.) để chạy được cả 2 nơi.
var FCM_VAPID_KEY = "BF0CTHAwLKexdsoO1C5QK7jl9hlJ1QRt_Zo2MpwKZJENa86PR3WkutuCB-lJ3oQlDPYL_xmBzUcHivDFAvGDWrc";
