// KOMATI — Cloud Function gửi thông báo đẩy khi có đơn hàng mới.
//
// Deploy: firebase deploy --only functions
// (cần: gói Blaze + Firebase CLI đã đăng nhập + npm install trong thư mục functions).
// Trigger: mỗi khi 1 document mới xuất hiện trong collection "orders".
// Chỉ báo đơn do NHÂN VIÊN bán (đơn Sếp tự bán trên máy tính thì không báo).
// Người nhận: các máy đã đăng ký nhận thông báo với vai trò Quản trị
// (collection "pushTokens" — xem initPushNotifications() trong js/app.js).
const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");

initializeApp();

// Bấm vào thông báo thì mở app thẳng vào tab Đơn hàng.
const APP_URL = "https://dangthaivn.github.io/komati-pos/index.html#orders";

// Tổng tiền hóa đơn — cùng công thức với orderStats() trong js/app.js.
function orderTotal(order) {
  let total = 0;
  for (const it of order.items || []) {
    total += (it.price || 0) * (it.qty || 0) - (it.discount || 0);
  }
  return Math.round(total - (order.discountValue || 0) + (order.shipping || 0));
}

function fmtVnd(n) {
  return Number(n || 0).toLocaleString("vi-VN");
}

function payLabel(payment) {
  if (payment === "cash") return "Tiền mặt";
  if (payment === "transfer") return "Chuyển khoản";
  return "Ghi nợ";
}

exports.notifyNewOrder = onDocumentCreated("orders/{orderId}", async (event) => {
  const order = event.data.data();
  if (!order || order.status !== "completed") return;
  // Đơn Sếp tự bán (tài khoản admin) thì không báo.
  if (order.createdBy === "admin" || order.createdByRole === "Quản trị") return;
  const db = getFirestore();
  const snap = await db.collection("pushTokens").where("role", "==", "Quản trị").get();
  const tokens = snap.docs.map((d) => d.data().token).filter(Boolean);
  if (!tokens.length) return;
  const total = orderTotal(order);
  const count = (order.items || []).length;
  const res = await getMessaging().sendEachForMulticast({
    tokens,
    notification: {
      title: `Đơn hàng mới ${order.code || ""}`,
      body: `${order.customerName || "Khách lẻ"} — ${fmtVnd(total)}đ · ${count} món · ${payLabel(order.payment)}`,
    },
    data: { orderId: event.params.orderId, code: String(order.code || "") },
    webpush: { fcm_options: { link: APP_URL } },
  });
  // Dọn token đã hết hạn / bị thu hồi để lần sau không gửi vào chỗ chết.
  const dead = [];
  res.responses.forEach((r, i) => {
    if (
      !r.success &&
      ["messaging/registration-token-not-registered", "messaging/invalid-registration-token"].includes(r.error && r.error.code)
    ) {
      dead.push(tokens[i]);
    }
  });
  await Promise.all(dead.map((t) => db.collection("pushTokens").doc(t).delete()));
});
