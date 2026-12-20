/* KOMATI service worker — ưu tiên MẠNG cho app shell.
 * Mỗi lần mở app là thử tải bản mới từ máy chủ trước, chỉ dùng bản đã lưu
 * khi mất mạng — để bản mới lên máy trong vòng vài chục giây, không còn bị
 * kẹt ở bản cũ như thời cache-first (bài học từ app chấm công + KOMATI v18).
 * QUAN TRỌNG: tăng số phiên bản CACHE sau MỖI lần deploy. */
const CACHE = "komati-v195";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./manifest.webmanifest",
  "./icons/favicon-32.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png",
  "./icons/icon-maskable-512.png",
  "./js/icons.js",
  "./js/template.js",
  "./js/db.js",
  "./js/auth.js",
  "./js/vendor/html2canvas.min.js",
  "./js/app.js",
  "./js/pos.js",
  "./js/vendor/html5-qrcode.min.js",
  "./firebase-config.js",
];
self.addEventListener("install", (e) => {
  // cache:"reload" — lúc cài bản mới luôn tải thẳng từ máy chủ, không dùng
  // bản cũ còn nằm trong bộ nhớ đệm của trình duyệt.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  // Không cache dữ liệu Firebase / Google Fonts / version.json — luôn lấy mới.
  if (url.hostname.includes("firestore.googleapis.com") || url.hostname.includes("firebaseio.com") || url.hostname.includes("googleapis.com") || url.hostname.includes("gstatic.com") || url.pathname.endsWith("/version.json")) {
    e.respondWith(fetch(e.request));
    return;
  }
  // App shell: ưu tiên mạng (luôn lấy bản mới nhất khi có mạng), rớt mạng
  // thì dùng bản đã lưu để vẫn dùng offline được.
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res && res.ok && res.type === "basic") {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match(e.request).then((hit) => hit || caches.match("./index.html")))
  );
});

/* ---- Thông báo đẩy đơn mới (FCM) ---- */
// Service worker này vừa là SW của app vừa là SW nhận push: khi app đang
// đóng, FCM đánh thức SW này để hiện thông báo lên màn hình khóa.
// Đặt ở CUỐI file, trong try/catch: nếu CDN Firebase lỗi thì chỉ mất push,
// app vẫn chạy bình thường (các handler ở trên đã đăng ký xong).
try {
  importScripts("https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js");
  importScripts("https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js");
  importScripts("./firebase-config.js");
  if (typeof KOMATI_FIREBASE_CONFIG !== "undefined" && KOMATI_FIREBASE_CONFIG.apiKey) {
    firebase.initializeApp(KOMATI_FIREBASE_CONFIG);
    firebase.messaging();
  }
} catch (e) { /* trình duyệt không hỗ trợ push thì app vẫn chạy bình thường */ }
