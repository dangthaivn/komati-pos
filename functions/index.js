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

// ---------------------------------------------------------------------------
// checkNewOrders — PHƯƠNG ÁN DỰ PHÒNG nếu trigger Firestore → Eventarc
// không hoạt động (đã thử đủ cách ngày 29/11 mà trigger vẫn 0 lần kích hoạt).
// HTTP function, chạy bằng Cloud Scheduler mỗi phút: quét các đơn hoàn thành
// trong 10 phút gần nhất, gửi thông báo cho những đơn chưa báo, rồi ghi dấu
// vào collection "notifiedOrders" (theo id đơn) để không gửi trùng.
// Deploy: gcloud functions deploy checkNewOrders --gen2 --region=asia-southeast1
//   --runtime=nodejs22 --source=. --entry-point=checkNewOrders --trigger-http
// Scheduler: gcloud scheduler jobs create http komati-check-orders
//   --schedule="* * * * *" --uri=<URL function> --http-method=GET
//   --oidc-service-account-email=689398001004-compute@developer.gserviceaccount.com
//   (cấp roles/run.invoker cho service account đó trên function).
// ---------------------------------------------------------------------------
const { onRequest } = require("firebase-functions/v2/https");

exports.checkNewOrders = onRequest({ region: "asia-southeast1" }, async (req, res) => {
  try {
    const db = getFirestore();
    const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const snap = await db
      .collection("orders")
      .where("time", ">", since)
      .orderBy("time", "asc")
      .limit(50)
      .get();
    const tokensSnap = await db.collection("pushTokens").where("role", "==", "Quản trị").get();
    const tokens = tokensSnap.docs.map((d) => d.data().token).filter(Boolean);
    let checked = 0;
    let sent = 0;
    let skipped = 0;
    for (const doc of snap.docs) {
      const order = doc.data();
      checked++;
      if (!order || order.status !== "completed") { skipped++; continue; }
      if (order.createdBy === "admin" || order.createdByRole === "Quản trị") { skipped++; continue; }
      const marker = await db.collection("notifiedOrders").doc(doc.id).get();
      if (marker.exists) { skipped++; continue; }
      if (!tokens.length) { skipped++; continue; }
      const total = orderTotal(order);
      const count = (order.items || []).length;
      const result = await getMessaging().sendEachForMulticast({
        tokens,
        notification: {
          title: `Đơn hàng mới ${order.code || ""}`,
          body: `${order.customerName || "Khách lẻ"} — ${fmtVnd(total)}đ · ${count} món · ${payLabel(order.payment)}`,
        },
        data: { orderId: doc.id, code: String(order.code || "") },
        webpush: { fcm_options: { link: APP_URL } },
      });
      const dead = [];
      result.responses.forEach((r, i) => {
        if (
          !r.success &&
          ["messaging/registration-token-not-registered", "messaging/invalid-registration-token"].includes(r.error && r.error.code)
        ) {
          dead.push(tokens[i]);
        }
      });
      await Promise.all(dead.map((t) => db.collection("pushTokens").doc(t).delete()));
      await db.collection("notifiedOrders").doc(doc.id).set({
        orderId: doc.id,
        code: order.code || "",
        notifiedAt: new Date().toISOString(),
      });
      sent++;
    }
    res.json({ ok: true, checked, sent, skipped });
  } catch (err) {
    res.status(500).json({ ok: false, error: String((err && err.message) || err) });
  }
});
