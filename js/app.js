/* KOMATI — logic chính: điều hướng, dashboard, hàng hóa, đơn hàng. */
// Phiên bản app — tăng cùng với CACHE trong sw.js sau MỖI lần deploy.
// Hiện ở màn hình đăng nhập và trong menu "Khác" để biết mình đang dùng bản nào.
const APP_VERSION = "v194";
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// Chỉ chấp nhận URL ảnh an toàn (http/https hoặc data:image/png|jpeg|jpg|webp|gif;base64)
// để chống Stored XSS qua thuộc tính src hoặc style background-image.
function safeImgUrl(u) {
  const s = String(u || "").trim();
  if (!s) return "";
  if (/^https?:\/\/[^\s"'<>()]+$/i.test(s)) return s;
  if (/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(s)) return s;
  return "";
}
const fmt = (n) => DB.fmtMoney(n);
// Hạn sử dụng ISO "2026-12-30" -> "30/12/2026" để hiện trong ô chọn lô.
const fmtHSD = (iso) => {
  if (!iso) return "—";
  const parts = String(iso).split("-");
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : String(iso);
};
const todayStr = () => DB.todayStr();
function dstr(d) { const p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; }
function dLabel(iso) { const [y, m, d] = iso.split("-"); return `${d}/${m}/${y}`; }
function moneyInput(v) { return DB.parseNum(v); }
// Tài khoản nhân viên (không phải Quản trị): ẩn số tiền lợi nhuận, ẩn nút hủy/trả hàng.
function isStaffUser() { const me = Auth.me(); return !!me && me.role !== "Quản trị"; }
function isAdminUser() { const me = Auth.me(); return !!me && me.role === "Quản trị"; }

/* ---------- Chống trùng lặp ---------- */
// Chuẩn hóa SĐT để so sánh: chỉ giữ chữ số, +84… → 0…
function normPhone(p) {
  let d = String(p || "").replace(/\D/g, "");
  if (d.startsWith("84") && d.length === 11) d = "0" + d.slice(2);
  return d;
}
function findCustomerByPhone(db, phone) {
  const n = normPhone(phone);
  if (!n) return null;
  return db.customers.find((c) => normPhone(c.phone) === n) || null;
}
// Tự sinh mã khách hàng không trùng (kể cả khi trước đó đã xóa khách hàng).
function nextCustomerCode(db) {
  const list = (db && db.customers) || [];
  let n = 1000000 + list.length + 1;
  let code;
  do { code = "KH" + String(n); n++; } while (list.some((c) => c.code === code));
  return code;
}
function findProductByCode(db, code, excludeId) {
  const c = String(code || "").trim().toLowerCase();
  if (!c) return null;
  return db.products.find((p) => String(p.code || "").trim().toLowerCase() === c && p.id !== excludeId) || null;
}

/* ---------- Modal dùng chung ---------- */
// Modal khóa bấm ra ngoài nền: click ra ngoài KHÔNG đóng — chỉ nút
// Lưu/Hủy/Đóng trong cửa sổ mới thoát được, để đang nhập dở mà lỡ bấm
// ra ngoài thì không mất cửa sổ và dữ liệu trên đó. Phím Esc vẫn thoát
// được (theo ý Sếp 01/12).
function openModal(html, wide = false) {
  const m = $("#modal"), card = $("#modalCard");
  card.className = "modal-card" + (wide === "xl" ? " xl" : wide ? " wide" : "");
  card.innerHTML = html;
  m.hidden = false;
  // Khóa cuộn màn hình sau lưng modal (điện thoại): vuốt chỉ cuộn nội
  // dung trong modal, không kéo trang chính phía sau.
  document.body.classList.add("modal-open");
  return card;
}
function closeModal() { document.body.classList.remove("modal-open"); $("#modal").hidden = true; $("#modalCard").innerHTML = ""; }
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });
// Con trỏ gõ bàn phím luôn nằm ở cuối nội dung khi bấm vào ô đã có giá trị
// (Sếp 09/12 — ảnh Sửa hàng hóa: con trỏ nằm ở đầu mã "SP0210"). Ô trống
// thì con trỏ ở đầu như mặc định; ô đã có giá trị thì con trỏ phải ở cuối
// đúng theo nội dung/số đã có. Chỉ áp dụng cho ô chữ (text/search/tel/url/
// password) và ô ghi chú dài; ô ngày, ô số, checkbox... giữ nguyên.
// setTimeout(0) để thắng vị trí con trỏ mặc định của trình duyệt khi bấm chuột.
document.addEventListener("focusin", (e) => {
  const el = e.target;
  if (!el || (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA")) return;
  if (el.tagName === "INPUT") {
    const t = (el.type || "text").toLowerCase();
    if (!["text", "search", "tel", "url", "password"].includes(t)) return;
  }
  if (!el.value) return;
  setTimeout(() => {
    try { el.setSelectionRange(el.value.length, el.value.length); } catch (err) { /* ô không cho đặt vùng chọn */ }
  }, 0);
});
function confirmBox(title, text, okLabel = "Xóa", okClass = "btn-danger") {
  return new Promise((resolve) => {
    const card = openModal(`<h3>${esc(title)}</h3><p style="color:#475569;line-height:1.5">${esc(text)}</p>
      <div class="modal-actions"><button class="btn btn-outline" id="cfCancel" type="button">Hủy</button>
      <button class="btn ${esc(okClass)}" id="cfOk" type="button">${esc(okLabel)}</button></div>`);
    $("#cfCancel", card).onclick = () => { closeModal(); resolve(false); };
    $("#cfOk", card).onclick = () => { closeModal(); resolve(true); };
  });
}

// Thông báo nhỏ giữa màn hình, thay cho alert() của trình duyệt (vừa xấu
// vừa hiện dòng "dangthaivn.github.io cho biết"). Bấm OK là tắt ngay;
// không bấm thì tự tắt — tin ngắn 1 giây, tin dài ở lại thêm cho kịp đọc.
const nativeAlert = window.alert.bind(window);
let toastTimer = null;
function notify(msg) {
  const t = $("#toast"), m = $("#toastMsg");
  if (!t || !m) { nativeAlert(msg); return; }
  m.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, Math.max(1000, Math.min(5000, String(msg).length * 40)));
}
function hideToast() { const t = $("#toast"); if (t) t.hidden = true; }
$("#toastOk").addEventListener("click", hideToast);

/* ---------- Khởi động ---------- */
let currentView = "dashboard";
async function boot() {
  const lv = $("#loginVersion"); if (lv) lv.textContent = "Phiên bản " + APP_VERSION;
  // Đăng ký service worker theo đúng số phiên bản (địa chỉ có kèm số phiên bản
  // nên trình duyệt luôn tải mới từ máy chủ, không dùng bản đệm). Mỗi lần mở
  // app là đăng ký lại — có bản mới là service worker mới tự cài trong nền.
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js?v=" + APP_VERSION).catch(() => {});
  }
  const lub = $("#loginUpdateBtn");
  if (lub) lub.onclick = (e) => checkAppUpdate(e.currentTarget);
  checkServerVersion();
  await DB.init();
  await Auth.ensureAdmin();
  const remembered = Auth.rememberedUser();
  if (remembered) $("#loginUser").value = remembered;
  const sess = Auth.restoreSession();
  if (sess) enterApp();
  else { $("#loginScreen").hidden = false; }
}
$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const u = $("#loginUser").value, p = $("#loginPass").value;
  const err = $("#loginError");
  const btn = $("#loginForm button[type=submit]");
  // Hiện trạng thái đang xử lý để Sếp biết app đang làm việc (lần đăng nhập
  // đầu tải dữ liệu nên mất vài giây, trước đây nút im lặng nên tưởng là hỏng).
  btn.disabled = true;
  const oldText = btn.textContent;
  btn.textContent = "Đang đăng nhập...";
  try {
    const res = await Auth.login(u, p, $("#loginRemember").checked);
    if (!res.ok) { err.textContent = res.error; err.hidden = false; return; }
    // Đăng nhập mới: thông báo HSD hiện lại nếu vẫn còn cảnh báo cần lưu ý.
    clearNotifSeen();
    Auth.setRememberedUser(u.trim(), $("#loginRemember").checked);
    err.hidden = true;
    enterApp();
  } finally {
    btn.disabled = false;
    btn.textContent = oldText;
  }
});
// Nút con mắt: hiện / ẩn mật khẩu đã gõ. Icon nét đơn giản như ảnh Sếp gửi.
const EYE_OPEN = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/><line x1="4" y1="4" x2="20" y2="20"/></svg>';
$("#togglePass").addEventListener("click", () => {
  const input = $("#loginPass");
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  $("#togglePass").innerHTML = show ? EYE_OFF : EYE_OPEN;
  $("#togglePass").setAttribute("aria-label", show ? "Ẩn mật khẩu" : "Hiện mật khẩu");
  input.focus();
});
function enterApp() {
  $("#loginScreen").hidden = true;
  $("#app").hidden = false;
  $("#currentUserLabel").textContent = Auth.me().name;
  applyPermissions();
  showView("dashboard");
  checkExpiry();
  // Bỏ gọi refreshOnlineBadge() thừa ở đây vì startOnlineOrderListener() ngay dưới
  // sẽ nhận snapshot ban đầu và tự cập nhật badge (giảm 1 lần đọc thừa lúc mở app).
  startOnlineOrderListener(); // nghe đơn online mới theo thời gian thực.
  startPreOrderReminders(); // nhắc đơn đặt hàng trước 1 ngày / 1 giờ.
  syncOldHistoryButtons();
  // Khi Quản trị đăng nhập: tự đồng bộ ngầm danh sách employees -> staffEmails
  // để toàn bộ nhân viên cũ (có doc ID emp_...) không bị khóa nhầm dưới rules isStaff().
  if (isAdminUser() && DB.isFirebase()) DB.syncAllStaffEmails().catch(() => {});
  // Mở app từ thông báo đẩy: vào thẳng tab Đơn hàng / Đơn online.
  if (window.location.hash === "#orders") {
    showView("orders");
    history.replaceState(null, "", window.location.pathname + window.location.search);
  } else if (window.location.hash === "#onlineOrders") {
    showView("onlineOrders");
    history.replaceState(null, "", window.location.pathname + window.location.search);
  } else if (window.location.hash === "#products") {
    // Mở app từ thông báo thay đổi tồn kho: vào thẳng tab Hàng hóa.
    showView("products");
    history.replaceState(null, "", window.location.pathname + window.location.search);
  } else if (window.location.hash === "#preOrders") {
    // Mở app từ thông báo nhắc đơn đặt hàng: vào thẳng tab Đơn đặt hàng.
    showView("preOrders");
    history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  initPushNotifications();
}

// ---- Thông báo đẩy đơn hàng mới (FCM) ----
// Chỉ đăng ký cho tài khoản Quản trị: khi nhân viên bán 1 đơn trên máy tính,
// Cloud Function gửi thông báo về máy Sếp (màn hình khóa + màn hình chính).
// Cần: khóa VAPID trong firebase-config.js + gói Blaze + function đã deploy.
// Chạy sau đăng nhập; mọi lỗi đều nuốt để app không bao giờ hỏng vì push.
async function initPushNotifications() {
  try {
    const me = Auth.me();
    if (!me) return;
    if (!("Notification" in window) || !("serviceWorker" in navigator)) return;
    if (typeof firebase === "undefined" || !firebase.messaging) return;
    if (!window.FCM_VAPID_KEY || window.FCM_VAPID_KEY.indexOf("CHƯA CÓ") === 0) return;
    if (!DB.isFirebase()) return;
    if (Notification.permission === "denied") return;
    if (Notification.permission === "default") {
      if (localStorage.getItem("komati_push_declined")) return;
      // Quản trị: báo đơn nhân viên bán tại quầy. Nhân viên: báo đơn online
      // khách mới đặt để chốt đơn nhanh (v132-dev — trước đây chỉ Quản trị
      // được hỏi bật thông báo nên máy nhân viên không nhận được gì).
      const promptBody = me.role === "Quản trị"
        ? "Khi nhân viên bán 1 đơn trên máy tính, điện thoại của Sếp sẽ báo lên màn hình khóa."
        : "Khi khách đặt đơn online, điện thoại này sẽ báo lên màn hình khóa để chốt đơn nhanh.";
      const ok = await confirmBox(
        "Bật thông báo đơn hàng mới?",
        promptBody,
        "Bật thông báo",
        "btn-primary"
      );
      if (!ok) { localStorage.setItem("komati_push_declined", "1"); return; }
      const perm = await Notification.requestPermission();
      if (perm !== "granted") return;
    }
    const messaging = firebase.messaging();
    const reg = await navigator.serviceWorker.ready;
    const token = await messaging.getToken({ vapidKey: window.FCM_VAPID_KEY, serviceWorkerRegistration: reg });
    if (!token) return;
    // Lưu token để Cloud Function biết gửi thông báo về máy nào.
    await DB.put("pushTokens", {
      id: token, token, username: me.username, role: me.role,
      platform: (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "",
      updatedAt: new Date().toISOString(),
    });
    // App đang mở: hiện thông báo trong app; KHÔNG gọi DB.reload() toàn DB.
    // Đơn online đã có onSnapshot tự cập nhật; chỉ đồng bộ chọn lọc products & orders
    // với chống dội (throttle) tối thiểu 30 giây/lần để tránh đốt lượt đọc Firestore.
    let fcmLastSyncAt = 0;
    messaging.onMessage(async (payload) => {
      const n = payload.notification || {};
      const title = String(n.title || "Đơn hàng mới");
      const body = String(n.body || "");
      notify(`${title}${body ? "\n" + body : ""}`);
      const txt = (title + " " + body).toLowerCase();
      if (txt.includes("online")) return;
      const now = Date.now();
      if (now - fcmLastSyncAt < 30000) return;
      fcmLastSyncAt = now;
      try {
        await DB.reloadCollections(["products", "orders"]);
        if (currentView === "orders") renderOrders();
        else if (currentView === "dashboard") renderDashboard();
        else if (currentView === "products") renderProducts();
        else if (currentView === "pos" && typeof renderPOS === "function") renderPOS();
      } catch (e) { /* dữ liệu cũ vẫn hiện, bấm Làm mới khi cần */ }
    });
  } catch (e) { console.warn("Không bật được thông báo đẩy:", e); }
}
$("#logoutBtn").addEventListener("click", () => { Auth.logout(); location.reload(); });
function applyPermissions() {
  const map = { dashboard: "dashboard", products: "products", orders: "orders", onlineOrders: "orders", preOrders: "orders", shopSettings: "shopSettings", customers: "customers", employees: "employees", cashbook: "cashbook", print: "print", pos: "pos" };
  $$(".nav-tab, .bn-tab").forEach((b) => {
    const v = b.dataset.view;
    if (v === "more") return;
    if (map[v] && !Auth.can(map[v])) b.style.display = "none"; else b.style.display = "";
  });
}

/* ---------- Điều hướng ---------- */
function showView(name) {
  if (name === "more") { openMoreMenu(); return; }
  const permMap = { dashboard: "dashboard", products: "products", orders: "orders", onlineOrders: "orders", preOrders: "orders", shopSettings: "shopSettings", customers: "customers", employees: "employees", cashbook: "cashbook", print: "print", pos: "pos" };
  if (permMap[name] && !Auth.can(permMap[name])) { notify("Tài khoản này không có quyền xem mục này."); return; }
  currentView = name;
  $$(".view").forEach((v) => (v.hidden = v.id !== "view-" + name));
  $$(".nav-tab").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  $$(".bn-tab").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  ({ dashboard: renderDashboard, products: renderProducts, orders: renderOrders, onlineOrders: renderOnlineOrders, preOrders: renderPreOrders, shopSettings: renderShopSettings, customers: renderCustomers, employees: renderEmployees, cashbook: renderCashbook, print: renderPrintSettings, pos: renderPOS }[name] || (() => {}))();
  // Vào tab Bán hàng trên điện thoại: chỉ hiện phần tìm kiếm hàng hóa.
  if (name === "pos" && typeof setPosMobileView === "function") setPosMobileView("pick");
  window.scrollTo({ top: 0 });
}
$("#topnav").addEventListener("click", (e) => { const b = e.target.closest(".nav-tab"); if (b) showView(b.dataset.view); });
$("#bottomnav").addEventListener("click", (e) => { const b = e.target.closest(".bn-tab"); if (b) showView(b.dataset.view); });
$("#posBtn").addEventListener("click", () => showView("pos"));
// Nhấn vào logo/chữ KOMATI trên thanh trên cùng cũng về Tổng quan (v180-dev).
$("#brandHome").addEventListener("click", () => showView("dashboard"));
function openMoreMenu() {
  // Thứ tự trong menu Khác: Đơn online - Đơn đặt hàng -
  // Khách hàng - Nhân viên - Cài đặt Website - In ấn - Đăng xuất -
  // Kiểm tra bản mới - Đóng.
  const items = [["onlineOrders", "🌐 Đơn online", "orders"], ["preOrders", "📅 Đơn đặt hàng", "orders"], ["customers", "👥 Khách hàng"], ["employees", "👤 Nhân viên"], ["shopSettings", "<img src='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAARW0lEQVR4nMU6a3BcV3nfOd953X3efUm7q5VkvaxIsmRLcixZEpaT2CYxjVOTWSeOTTygVG7cQtNJCXag3RbiJIANE0qmmLYTYDrDYBeSGBpKy8AkUBqoG3CSkokhT8NMHCsQPyJrd++9X3/sveuNMXESzPDNnJndPed+r/u9zwJcXGAAgG+wj/6Zi0rwogMRqXXr1sljx45Bc3MzAADce++9zuLe3jIQBXTp90H77QIDAHZw375QT0/33mw2+2zIsl6ytD5maXPMGPNSKpl8vrOz8+/37t2bbHjmD8bsucCJCDvb2/89pCRJBmQEkhFIGpG0QFKckZGC2tvbfnjkyBENAPw8uH6vQjXaL/e/Q7FYRACAqenpP4qFw6Q4K1tSuIoz0sjrywh0leALxigaXrp0q49HNOAOfOdCfvQ64G/hnItCEBEhInoA4AIAHjhwgAEA/PIXv1harpQ9zjkjIm6Fwo8LIR9BFI8oYw4BZxwYQ891vbm5ufFzcXPOXSJCIQT5uC+KAAwAOOfcGx4afl/Ktr+fsOM/zWebvzk1NXUFY8wFACyVStzzPAkEnMgjISVcsW7d++crlekz1eq0FY5c1+CxvFwuQ6lUCt6iNzU1NdmUSX0tmbCfikcjjw709d0spQz4e9tmxQAAhRAw0N9/j6UtkshJCk4CGcXjcRoeHg5MAS4dG7tTS0mas3LEaFo9NXUFAHCf0SVScFISq0oitba27Ameu+qqq25I2HEXkdVxh0MWLVky8IXfRQgGACilhN7u7r1hrUlxXtUSKwKZp5WoCM7cWCRMY8uXb52ZuXGot7fn+0qgp5FXI0bTussvvwwAgDEGANAvBfe0RFcL7hWy2e8Xi8Vla9euvT6VTJBg4BkpKpIzVwusKuTlkNHU19v7toVAIQT0X9J/T9hYpDirGIGOUZKSCZuk4GRJ4WhEikfClEzEPSmQtBSeEVgNKemNL18+3SDAoEBGWqJj1c5QKhEnOx4lgayGizPK2DaFlSKD3FXIK5ZRdMni7vuIiL0VIRAAYHTZspmQsUgwVjECXUtJamvJPbhjdnYsl21+UTIgS4qqREYCGSmJFYmMJANK2XEaGxtbFLzNNWvW5GOxSAUZ1MKpwIpE5glkpJWoCgaUy6Rf3jE7O9Xf07PfCCQl0BXIKiFL09DQ0K2NvF0IGBHxbHPTYwK5q5WoWFp5bYWWBw4ePBgCANixY0d3S7b5BeRASmIVOZBWgmKxaDmbzX5v9erVWzjn4GuNM8ZgYtXEhkK+8N2knThjlA6ErnIGlM/lXr7++uuHAGpZfHFPz79aWnlGYEVx7iZs+6dE9KbeAPORSDseO6ok9wRyJ51KnimVdl0CADA+Pm4BAGzfvr2ntZB72rI0pVPJUwN9vXs3bNjQ79tsnXkfJwcAEELCddddt7iro+uj6VTyFaMl5XPNz99www2DAADT09MGAOBL+/d3NKfT85KBa0lBRqmjxWJRNfL4RsCJiLW25B+uOaysKIHUks8+c/PNN3cCAIyOjkoAgPvu+7Td29u1+qabtnb4tg4AIOFsgmoE9PcAGMD27dtbuhctmi6VSulGnLfffntLPpd9QiL3rJpjey35/CHfDy7sA0WoZdbp6ek1dtwmZMyxpHCMQCrk88/edNNNHQBnM3ADBBoCRIRt27ZlAaDVALRu3LixSYjXyaQbv0xPTwsAgNIHP5hfVCg8pRiQlsJBDk4sGqHx8fGNDUq4MBSLRWSMweT45J/b0ShJBl7NYZFaC61P33XXXQkAYKVSiReLgIH29u3Zlx5eOnxbKpl8JB6LnpCCL0iBC5FQ+NeZZPp/+vr6PrJr9+5mn4woFgHBN7V9+/aFCi35Q4oxsqSoSOReJGzRkiX972eMnU9hvxUQaiZgGGPwjomJP7Uj4apG7imB1Wg4TO9cs2ZDg+YQAGBycnxTcybzy5DWpAWSQE5KoquVcAVykgJJK0mZVOrYOyYnt/lOXq+Bevr7V4RDFmnkjkbuRsMhZ9myZR/wTdPUBC7+Rj/RWEoEGy4AOACwQETwztWrvy6l9IiIiDwUSpxqaWs7DABw+vRpxjl3R5ctu/Xxw49/5VevHM97TrUCRC7nDACAe57HGQcAIBc8r/Lqr15pevLxx78wOjy8GxHd0dFRDgDsmvXrX7Ss0JznEQciQi5ooGfgW1TrHxYAwDlw4IALtT6Cncs0AwASQsDo6OjakydPjlWrVcMY806dPDn+6itzawGgwhBVvtDyiWeeff5D3V2kf/5zKE+Ojb37yad++tXTr51yJQoixxPKaDCW9VgoHPoZZxzmz5zpOnPmzPL5114Dieg4jgMmHBU9i3ve+9hjj32hG0D/HKDc29Pz4V+8+MIdrutWPALV1Jx7NBQKfdvxHKa1djOZzOGHH374fsZYIES9O+I/+clPwj0dHd+MhiyylCQjxdkl0FOceXY8Vtm8eXNP8MyePXvS2UzmmF8KVKVAymWzT09NTV0hhADGGDDGQSkF09PTU7ls9rCWgrQUVYHMTSXiJ2ZnZ3M+PnbHHbfn0qnEKYHMM37GtpSsr2jIora21u/u3HlzIngGAEAwxqCrq+sTIa1IIy9r5BUjsOyvqhFYkQwonUr+ABEB/IjT19d3m6U0GYELBjk1ZzJP79q9O9NgnoGNcwCA/fv3J/P53GHfPxa0EtTd2XmHf15xzqHQkv+WQEZGYsWnXTaCl41fIymJtLin6585x8CHAB566CFt2/ZRhdwNygYtsL4UckrGY9Xx8Utv8KWWjDGIx2L/rYTwNPJqLBxy1172jlUAAP39/fWQGkAQqdatW7c0GglXpeCOEtxLJuyniCgIBmz80kuvtOOxeRXQx7OdnZHCE8jchB0/XiqVQnXkK1asiFnGzGm/DbQj4R8bYyYBYAoAJoQQkxMTE72Mcyj52tyyZUsuFg2floJ7Ahk1Nzc95sf6N+oxEBEhk858VyOSRu6GtCqPjo62Nbw1mJiY6BJCTALABABMJSKJyaZ05keCc9JKkEB+HABidawTvRNRo83LgbRGiP8AAN+GGTRk2XpZkM0m+7SS9Ro/acc/5++fLwsHIACA9fb03muEII28HDaaxsfHJwHqyZEHhALaQghoyxX+8xwBogHCRuZqH1gNiR/C4Hxnqqcr1Ljvus6bHpMoLRljDIiAERHMz887556hGgMAAOA4DlTJgfNNYgQAgOM6r0sOiCK8ZdN1l3qVikbNvWoVgHN+5Mtf/vJcCYD/HQBcec01Jw4+eP/8wsKCRUQQjkSHXztTJsdxvDfgnRhj9MrxuU6PPIBau0pSyjkAgAMHDhAAeNu2bbPn5+e7jBFqYcHBdNr2vn7w32yqC3COIPv377eSduIlyZlrCXQtKbxYNEzxWITisSjFIlFKJZJzqyZXXQW+mRARSybsH0uBnhDcicUi1Q0bNgwDnHXYRgjqneLVV3fHorF5hdzVnHvJePyZh2pjFgQAtn79+lWpVPqlSDhEdizq8xAhoyUpiZ4U3A1ZZm7r1q3husIZY9Db2/tPRkmSyBa0xKpAVkEOZcFZVXFeEQyo0NLyvcYw2tHe/mGjFBmBCwo5tbUWfnzo0KF4gNd/w/Vyg4iwrZD/jj8rWtAS6ZLF3Z/xz2vOObS1FQ4K5CSQVQUyBzkrI4eykrwqBV8QiNRWKHylXooE7drOnTtTLS25H4QsTUpifWmJZAnhaWReNBw+uWXLlnriueWWW3JN6fQJycC1BFa1RCoU8o9ec801yxr6AuCIsHnz5ksWtbZ+OyQlWQIdwcFJpRKV2dnZrgDfnXfemUqnEr/2+26vkQ8lkYyS1JpveWL79u0t0BBQAM42MnpoaGAmnU7ebduxvZbWH0vEYo9o5KQFli1jqLe3928DjQEATE1M/IkdCZNirGJqGZYSdszt6Fj0nXg8fkcsEikV8vlvxGOxeV3L6lXFWSVsaRoZGfkgAKvnjWXLhm71FVhWUlA6lTyMyD7GGNyhpfxoX9/imeeee8408twIr/shCJ0zMzPdKTteUZw5EpmXTiXmbvHT/+joqOSIsHRw8K5YOEKCM1ISywKZp2rTOD8J+RM6iQsCGYUtQ10dHZ/2zUAAANu7d28yl82+JBl4Gnk1Ho06GzduvPRcJn8b840bAgBEe62EhYmxsQ3JWLSskbtK8KplKVq5YsW7AM6W04gII0tH/ixhx08YJUkKToozxy9LypozR3FGRglKJuKnh4aW3Or7Eg+ce2BgYMLSOiinvUgoVB0ZGdnk82XgrD+9hcnE6Oi74tFoRdfau6rgjJoy6aMzM9c3Q72hKQbOCjMzM93d3Z17UsnEkUQ85oUtQ2GjKR4Je/FI5Ge9XV33zs7OXhLQaEhc7OadOxO5bPZnCjkZKaoK0YtFIt7K0dHN/vk3NwYNmoYNG9aPJRN2WfpzG8mAmjKZlzdt2rS04Vwj1NtEIlI33njjwMDAwOqurq7VV1999cCTTz6pzne2EdfWrVu7s02Z54TgZKRwFGdeMhbzLl91+dpGxV4IkHMO+Vz2G7KGqKw5o2wmPXfttde+Ls4TkSgWiyv9FjMABed/zayR8QceeCBaLBZXHiHSjTjf8573LG5qSj/vK64iGVB7e/sPG4Zbbwj1sUoyEXtBCu4piU48Ej4xc+ONQwAA7e3tBgBg9+7dzYtaC/8Vj0Yok0q92L948V+WSqUm37YDbTUu4JzDrl27MoODA3+Rbc48Y8ei1JLLHdpWLGYBAK7s7tYAAKVSqS2dsE8pzlwj0LMs68XZ2VnZyOMbCkFEPJNOPi6Q1QZbRlULhfw9AXOfLJWaFrUWDhtEUgyqijMKG00p2z7e1tr2tRUrVlzmRzEG/mBrzfSaqXxz85dSSftly9KkOCNVS5LUlM484ecXEEJA56LOT4W1dvyQ66aSyWf9kvtNCSAAAEZGlv1VyNIkkJWVRM8yigqFwj/cfffdba2trU8EI0JTG+g6RmBFck7IkBK2XZ5eMV3wibGtW7c2pZOpU8jPjiGVH22MwKpEQZl0+v92vG9He09X16dDxiJd6zPKlhTU39//175C3txoEWrDLd7R0XGf0YoU8ooW6IaNpnQi8SstkLRERyL3QpamWCRMohY9PI28HDGGLrvssvUAtXwipRz0uzDHr2coGglRJBwiWcsXjhGC0onEq2FjSAt0FWJFS0U9nZ33+2PF844Wz+cUBLWqEY4ePfrelmzuiwJRguc5nus6p06eSHDGqq7nkRWy2JLBwduXDC1dlcmkf0hAAESMMSClVP2WpVqtOozVpglEANFo9H9Hl69Ys6ijfUYbA57nMc6gevrkibjnOi4QOYhCZrO5rx555plNvvYJ3uLNJgMALoSA7o6OL4a0CibLJDmjWCxCk5MrPxL4xeTkyk8YKUhzXo4YTVMrV14BAMJPVIONFxzt7a2fDIgMDw29Lx4Jk+SMFHJSyMmSgjra2r5KRBIamve3A3UhhoaG/iZh209FI5EX8rncj5YvX349q5UCulgs4sjIyGe0lKSxdkNTLP7xKEDNhIwxrY0C5HLZzxaLRQyy/eSqVe8uFAqHUqnU8VQqdWRwcPBOP2wGV1G/E9SlJyJWKpVCDXNODr7T9/T0fFQJ4RnklZCSFIuEH5SInzNK/WM8FnnQr+crSqLbuWjRZ/3n66W2lBL27NmTbog2r6N9MYTA830PapnegYFrIyGLFPKylugp0VCSK0Gq9lvZMpr6+3vf2yAAwG9Gl4v+l4RGxs93Oc2PHDmiC4X8o1oJkoITcnCQQ9VfjhScBOeUbco+8fGPfzwKv/2i+w9yg88AAHZ94APNnZ3t/5Kw48fTqSQFK5NOUTwemevs6Ljfb0YA3vwd9YUJXyRgAECMc/jQbbclTp8+3QwAoBSABgWvnjlz7POf//yvXdetn72ItC8aXOhvAkFCumjw/1Giy2tLFDnFAAAAAElFTkSuQmCC' class='menu-gear-icon' alt=''> Cài đặt Website", "shopSettings"], ["print", "🖨️ In ấn"]];
  const card = openModal(`<h3>Mục khác</h3><div style="display:grid;gap:8px;margin-top:12px">
    ${items.filter(([v, , perm]) => Auth.can(perm || v)).map(([v, l]) => `<button class="btn btn-outline" data-go="${v}" type="button" style="text-align:left">${l}</button>`).join("")}
    <button class="btn btn-outline" id="moreLogout" type="button" style="text-align:left"><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAAGFklEQVR4nO2dyYscVRjAf73M9ERlNFESxXgQTEJEk2iMJ8UoahYVIcnFKAgu8aIg3vwPBD148KB4EcUluAdUFEFQVGJwNA4ZXCIGIy6ghMmMzjjT3eXhex9V09bM9Db1vap5Pyi6U1tev9/b66ukFEXRMDANlAhkSQQMVZHMnzFOzLKlTCj5lpTK1ilY7gQBxgQBxgQBxgQBxgQBxgQBxgQBxgQBxgQBxgQBxgQBxgQBxgQBxgQBxgQBxgQBxgQBxgQBxgQBxgQBxgQBxlStE9BHkr+liQQ+RUZpaZsiCain7Cu7LWrZvKEIAkpIJj8ErAO+AI4Cx4FJpDYkqbhrIuKaYkYpiqIa8K9lInqgAjSAPcDrLcd+AcaAL4EjwChwgvSaogWxyf+FLSW1vNeAMiJgrfucAQYRMWvddrM7dwb4CRFxBBEzBvzGXClaOzLBJwFamjtBM2rWXT/gvs8CQy3nDgIb3LbP7TsN/AB8jUj5HPiGDCX4JKDTzE+iAcZV4DPgbuAKYCtwFXApcFHKdcPunK3AvUim3wm8THcFomN8EFBCSucTwHVIG5w2PymRHskdAauQzNJMO+G2N905ZwKXAJuBbcCVSE04N3GfKWAFsBsRkEnUuLUAzbBrgAd7vJe24zoqqhCPdP5GRkZHgefdeecBG4EtwD3A5e78TN+VsBagnIWIqCO1odfS12z51NqjNasB/Al84rYLEBF6bmb4IkCbjzLwB/Cw27dQZ9h019SBXcB9C9xfJ2DJIaY2fQ3gjO6T3hu+CEiW1NPAwQ6vPwe4v8NrIuJal+XYfw6+CEhSAWrEtaK15CoRkv460snmEl8ERC3fG0ima8daJl1CKXFuLvFlOVpLep24L2gCVwM73HdfCktfsRagJf9XpDRXgb+Qmexm4B3gXeAmRE7hJFgLaCIZP4LMQJ8C7kLa9PeQsXoTOISs6RROgrUAiGvBS8iS8nfAP8AjxH3AIPA2BZTggwClgmSspukV4A7i/qCQErIWUEYyLm0rJc4pI6uZrwH7E8dVwg5EwkCGaV8SshagQ8t2tml3zUHgRuAUMuSsAW8BO5EFNJ9qccdkVY21GTkAbEdGOe1mXAWYQASsQuSohD3IKCm3zVHWArYj7Xq3RIiQJtL8HAKuB8Z7TJ8ZWVfffq00RkjaJ5AH75U+3TdzsqoBulTwBvAz0pa3K7+KlPB9wCak+RpAmqRdwFfAtf1MbJZkLeBVt3XKTmReoJk/jmT+YURkWqRDLsi689KYnHYYQEY5+4EXiSdsE8hjw8PIUHU69eqckLWAhR5yqxytLVPAXuAF4qiHKeBW5MG7LkXnGp/G0K0PR/YiD8f1ydc0cBvwMQXJfPBDgDZJB4DnkFXQIeBJ4pnuDHA78BEFynywn8BoVMQ24Bm3bwsSNrIb+AA4H2l2PqRgmQ/2ApQ1xHGZw0i6RoFbEAHvU8DMB38E6LxAYz01OGvEHc/1UHMhfBFQavmuM1vtA+abuGn6fejLusIXAUkaxOHyi5V6PT65dMlZWnwRoCU4As5Ggqz0ceV8YSl6XQO4wZ3XzVrTfDGnmeCLAB0N1YHVwLNd3GOxp2Slli1KfM528ff1BV8EjCMS+rWqqf2I1iwdYbWGOTaQCOnVzBWSGdYCNP7zU+Ax4vD05HtcaWigrQZmrWFu/H9aqa4hb8xsAC5z20bgYmAlMtnrZyFoC2sBEGfWoz3c4wHg6cSfVwLrkQzehLygsQ64EBGRhu4/1UM6OsYHAYo+6eoEnZxpqa0j0XTfIzFF7TKJPKcYAR4nrllLjk8CuvnBGnZeddfPIiV5vnDzJhL+fhw4hrwPdgz4EXlZL/MYU58EdIP2ESeRWrAicWzC7f8WyehR9/2kO5aG1sLMOuK8vycMc1/UXo+8hjSGlPLfSc/M5Gzb8i36WhEELEZyROXbP1eQ+xe1kyR/S3L2nEln2i1FEpDL1dLcriIWhSDAmCDAmCDAmCDAmCDAmCDAmCDAmCDAmCDAmCDAmCDAmCDAmCDAmCDAmCDAmCDAmCDAmCDAmCDAmCDAmCDAGP3/VQI2RFXisGyz13SWKREw9B8vn2BSHyT9WQAAAABJRU5ErkJggg==" class="logout-icon logout-icon-dark" alt=""> Đăng xuất</button>
    <button class="btn btn-outline" id="moreUpdate" type="button" style="text-align:left">⟳ Kiểm tra bản mới</button>
    <button class="btn btn-outline" id="moreClose" type="button" style="text-align:left">✕ Đóng</button>
    <p class="muted" style="text-align:center;margin:4px 0 0">Phiên bản ${APP_VERSION}</p></div>`);
  $$("[data-go]", card).forEach((b) => (b.onclick = () => { closeModal(); showView(b.dataset.go); }));
  $("#moreLogout", card).onclick = () => { Auth.logout(); location.reload(); };
  $("#moreClose", card).onclick = () => closeModal();
  $("#moreUpdate", card).onclick = (e) => checkAppUpdate(e.currentTarget);
}

// Hỏi thẳng máy chủ (không qua bộ nhớ đệm) xem bản mới nhất là bao nhiêu:
// nếu có bản mới hơn thì nút cập nhật ở màn hình đăng nhập hiện rõ để bấm là lên.
async function checkServerVersion() {
  try {
    const res = await fetch("./version.json", { cache: "no-store" });
    const data = await res.json();
    const server = String(data.version || "");
    if (!server || server === APP_VERSION) return;
    const btn = $("#loginUpdateBtn");
    if (btn) {
      btn.textContent = `Có bản mới ${server} — bấm để cập nhật`;
      btn.classList.remove("btn-outline"); btn.classList.add("btn-primary");
      btn.dataset.serverVersion = server;
    }
  } catch (e) { /* mất mạng: để nút kiểm tra thủ công */ }
}

// Cập nhật bản mới — chỉ chạy khi Sếp bấm, không tự động tải lại.
// Hỏi thẳng máy chủ xem bản mới nhất là bao nhiêu, rồi gỡ service worker cũ
// và đăng ký lại đúng bản đó (địa chỉ có kèm số phiên bản nên trình duyệt
// luôn tải mới từ máy chủ, không dùng bản cũ trong bộ nhớ đệm).
async function checkAppUpdate(btn) {
  btn.disabled = true; btn.textContent = "⏳ Đang kiểm tra bản mới…";
  let server = btn.dataset.serverVersion || "";
  try {
    const res = await fetch("./version.json", { cache: "no-store" });
    const data = await res.json();
    server = String(data.version || "") || server;
  } catch (e) { /* mất mạng: thử cách cũ bên dưới */ }
  if (server && server !== APP_VERSION) {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
      if (window.caches) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      const reg = await navigator.serviceWorker.register("./sw.js?v=" + server);
      const sw = reg.installing || reg.waiting || reg.active;
      if (sw && sw.state !== "activated") {
        await new Promise((resolve) => {
          const t = setTimeout(resolve, 10000);
          sw.addEventListener("statechange", () => { if (sw.state === "activated") { clearTimeout(t); resolve(); } });
        });
      }
    } catch (e) { /* bỏ qua, vẫn tải lại trang */ }
    const url = new URL(location.href);
    url.searchParams.set("v", Date.now().toString(36));
    location.replace(url.toString());
    return;
  }
  if (server === APP_VERSION) {
    btn.textContent = "✓ Đang là bản mới nhất";
    setTimeout(() => { btn.disabled = false; btn.textContent = "⟳ Kiểm tra bản mới"; }, 2000);
    return;
  }
  // Không hỏi được máy chủ: thử cập nhật service worker theo cách thường.
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg) {
      await reg.update();
      const nw = reg.installing || reg.waiting;
      if (nw) await new Promise((resolve) => {
        const t = setTimeout(resolve, 10000);
        nw.addEventListener("statechange", () => { if (nw.state === "activated") { clearTimeout(t); resolve(); } });
      });
    }
  } catch (e) { /* bỏ qua, vẫn tải lại trang */ }
  location.reload();
}

/* ---------- Khoảng thời gian ---------- */
function periodRange(kind, customDate) {
  const now = new Date();
  const start = new Date(now), end = new Date(now);
  if (kind === "today") { /* mặc định hôm nay */ }
  else if (kind === "yesterday") { start.setDate(now.getDate() - 1); end.setDate(now.getDate() - 1); }
  else if (kind === "week") { const dow = (now.getDay() + 6) % 7; start.setDate(now.getDate() - dow); }
  else if (kind === "month") { start.setDate(1); }
  else if (kind === "custom" && customDate) { start.setTime(new Date(customDate).getTime()); end.setTime(new Date(customDate).getTime()); }
  return { from: dstr(start), to: dstr(end) };
}
function inRange(dateISO, from, to) { return dateISO >= from && dateISO <= to; }

/* ---------- DASHBOARD ---------- */
function orderStats(order) {
  let revenue = 0, cogs = 0;
  const db = DB.get();
  for (const it of order.items) {
    const p = db.products.find((x) => x.id === it.productId);
    revenue += it.price * it.qty - (it.discount || 0);
    // Giỏ combo: giá vốn đã chốt theo thành phần lúc bán (it.costPrice),
    // không lấy giá vốn hiện tại của giỏ (giỏ không có giá vốn riêng).
    cogs += (it.costPrice != null ? it.costPrice : (p ? p.costPrice : it.price * 0.8)) * it.qty;
  }
  // Phí ship là tiền thu hộ shipper, không phải doanh thu của cửa hàng
  // (v75-dev): tách riêng tiền hàng (goods) và phí ship (ship); lợi nhuận
  // gộp chỉ tính trên tiền hàng, không cộng phí ship vào.
  const ship = order.shipping || 0;
  revenue = revenue - (order.discountValue || 0) + ship;
  const goods = revenue - ship;
  return { revenue, cogs, goods, ship, profit: goods - cogs };
}
// Tiền mặt thực nhận của 1 đơn: đơn COD thì shipper đã giữ phí ship nên
// két chỉ nhận tiền hàng; đơn COD mà shipper trả bằng chuyển khoản thì két
// nhận 0 (tiền hàng vào ngân hàng, xem transferInOf); các đơn khác két/bank
// nhận đủ tổng tiền.
function cashInOf(o) { const s = orderStats(o); if (o.payment === "cod") return o.codMethod === "transfer" ? 0 : s.goods; return s.revenue; }
// Tiền vào ngân hàng theo đơn: đơn Chuyển khoản nhận đủ tổng; đơn COD mà
// shipper trả bằng chuyển khoản thì ngân hàng chỉ nhận tiền hàng (shipper
// giữ phí ship). Đơn COD trả tiền mặt thì 0 (tiền vào két, xem cashInOf).
function transferInOf(o) { const s = orderStats(o); if (o.payment === "transfer") return s.revenue; if (o.payment === "cod" && o.codMethod === "transfer") return s.goods; return 0; }
// Nhãn hình thức thanh toán (dùng ở danh sách đơn, chi tiết đơn, hóa đơn in).
const payLabel = (p) => p === "cash" ? "Tiền mặt" : p === "transfer" ? "Chuyển khoản" : p === "cod" ? "COD" : "Ghi nợ";
// Nhãn hình thức thanh toán của 1 đơn (dùng ở chi tiết đơn, hóa đơn in):
// COD thì ghi rõ shipper trả bằng tiền mặt hay chuyển khoản.
const payLabelOrder = (o) => o.payment === "cod" && o.codMethod === "transfer" ? "COD (Chuyển khoản)" : payLabel(o.payment);
// Hẹn giờ tắt số tiền khi chạm vào cột biểu đồ doanh thu (điện thoại, v179-dev).
let revAmtTimer = null;
function renderDashboard() {
  const db = DB.get();
  const kind = $("#periodSelect").value;
  const custom = $("#periodDate").value;
  const { from, to } = periodRange(kind, custom);
  const orders = db.orders.filter((o) => inRange(o.date, from, to));
  const done = orders.filter((o) => o.status === "completed");
  const ret = orders.filter((o) => o.status !== "completed");
  let revenue = 0, profit = 0, returns = 0, shipHeld = 0;
  // Doanh thu = tiền hàng (không gồm phí ship thu hộ); phí ship của các
  // đơn không phải COD hiện riêng ở dòng dưới (quy tắc 3 của Sếp).
  for (const o of done) { const s = orderStats(o); revenue += s.goods; profit += s.profit; if (o.payment !== "cod") shipHeld += s.ship; }
  for (const o of ret) { const s = orderStats(o); returns += s.revenue; }
  $("#statRevenue").textContent = fmt(revenue) + "đ";
  $("#statRevenueSub").textContent = done.length + " hóa đơn · " + (kind === "today" ? "hôm nay" : `${dLabel(from)} → ${dLabel(to)}`) + (shipHeld > 0 ? ` · Thu hộ ship ${fmt(shipHeld)}đ` : "");
  $("#statReturns").textContent = fmt(returns) + "đ";
  $("#statReturnsSub").textContent = ret.length + " đơn hủy / trả";
  const staff = isStaffUser();
  $("#statProfit").textContent = staff ? "*****" : fmt(profit) + "đ";
  $("#statProfitSub").textContent = staff ? "" : "Doanh thu − giá vốn";
  $("#statOrders").textContent = orders.length;
  $("#statOrdersSub").textContent = done.length + " hoàn thành · " + ret.length + " hủy/trả";

  // Biểu đồ doanh thu từng ngày trong tháng
  const [y, m] = (kind === "custom" && custom ? custom : todayStr()).split("-").map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  $("#revMonthLabel").textContent = `Tháng ${m}/${y}`;
  const byDay = {};
  for (const o of db.orders) {
    if (o.status !== "completed" || !o.date.startsWith(`${y}-${String(m).padStart(2, "0")}`)) continue;
    byDay[o.date] = (byDay[o.date] || 0) + orderStats(o).goods;
  }
  const max = Math.max(1, ...Object.values(byDay));
  const todayKey = todayStr();
  let html = "";
  for (let d = 1; d <= daysInMonth; d++) {
    const key = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const v = byDay[key] || 0;
    html += `<div class="bar-col${key === todayKey && v ? " today" : ""}"><span class="bar-val">${v ? (v >= 1e6 ? (v / 1e6).toFixed(1) + "tr" : Math.round(v / 1000) + "k") : ""}</span>
      <div class="bar" style="height:${Math.max(1.5, (v / max) * 70)}%"></div><span class="bar-lab">${d % 5 === 0 ? d : ""}</span></div>`;
  }
  $("#revChart").innerHTML = html;
  // Điện thoại: chạm vào cột thì hiện số tiền cột đó 3 giây rồi tự tắt
  // (v179-dev). Máy tính hiện đủ số tiền mọi ngày nên không cần.
  $("#revChart").querySelectorAll(".bar-col").forEach((col) => {
    col.addEventListener("click", () => {
      if (!window.matchMedia("(max-width: 720px)").matches) return;
      if (!col.querySelector(".bar-val").textContent.trim()) return;
      $("#revChart").querySelectorAll(".bar-col.show-amt").forEach((c) => c.classList.remove("show-amt"));
      col.classList.add("show-amt");
      clearTimeout(revAmtTimer);
      revAmtTimer = setTimeout(() => col.classList.remove("show-amt"), 3000);
    });
  });

  // Top 10: biểu đồ cột ngang, luôn chia sẵn 10 dòng; có số liệu thì điền vào.
  const renderHbar = (el, entries, max, colorClass) => {
    const rows = [];
    for (let i = 0; i < 10; i++) {
      const [n, v] = entries[i] || [null, 0];
      rows.push(n
        ? `<div class="hbar-row"><span class="hbar-name">${esc(n)}</span><div class="hbar-track"><i class="hbar-fill ${colorClass}" style="width:${Math.max(2, (v / max) * 100)}%"></i></div><b class="hbar-val">${fmt(v)}đ</b></div>`
        : `<div class="hbar-row hbar-empty"><span class="hbar-name">—</span><div class="hbar-track"></div><span class="hbar-val"></span></div>`);
    }
    $(el).innerHTML = rows.join("");
  };

  // Top 10 sản phẩm
  const prodAgg = {};
  for (const o of done) for (const it of o.items) {
    prodAgg[it.name] = (prodAgg[it.name] || 0) + it.price * it.qty - (it.discount || 0);
  }
  const topP = Object.entries(prodAgg).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const maxP = Math.max(1, ...(topP.map((x) => x[1])));
  renderHbar("#topProducts", topP, maxP, "hbar-green");

  // Top 10 khách hàng
  const custAgg = {};
  for (const o of done) {
    const name = o.customerName || "Khách lẻ";
    custAgg[name] = (custAgg[name] || 0) + orderStats(o).revenue;
  }
  const topC = Object.entries(custAgg).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const maxC = Math.max(1, ...(topC.map((x) => x[1])));
  renderHbar("#topCustomers", topC, maxC, "hbar-amber");

  // Hoạt động gần đây: xếp mới nhất trước rồi mới lấy 12 mục đầu (dự phòng
  // cho trường hợp thứ tự trong bộ nhớ bị xáo — xem ghi chú ở db.js).
  const sortedActivity = [...db.activity].sort((a, b) => String(b.time || "").localeCompare(String(a.time || "")));
  // Nhân viên xem Hoạt động gần đây: hoạt động nhập kho (📥) ẩn số tiền
  // thành ****** — chỉ còn dòng chữ "Nhập kho bao nhiêu ..." (giá vốn
  // nhập hàng không cho nhân viên thấy, giống lợi nhuận gộp đã ẩn ở trên).
  $("#activityFeed").innerHTML = sortedActivity.slice(0, 12).map((a) =>
    `<div class="activity-item"><span class="ico">${a.icon}</span><div><div>${esc(a.text)}</div>
    <div class="time">${new Date(a.time).toLocaleString("vi-VN")}</div></div>
    ${a.amount != null ? `<span class="amt">${staff && a.icon === "📥" ? "******" : fmt(a.amount) + "đ"}</span>` : ""}</div>`).join("")
    || `<p class="muted">Chưa có hoạt động nào.</p>`;
  // Số trên chuông theo cảnh báo HSD hiện tại (tồn kho đổi thì số đổi theo).
  updateNotifBadge();
}
$("#periodSelect").addEventListener("change", (e) => {
  $("#periodDate").hidden = e.target.value !== "custom";
  if (e.target.value !== "custom") renderDashboard();
});
$("#periodDate").addEventListener("change", async () => {
  const val = $("#periodDate").value;
  if (val && DB.isFirebase() && !DB.isFullHistoryLoaded() && val < DB.historyCutoffDate()) {
    await ensureFullHistory(null, true);
  }
  renderDashboard();
});

/* ---------- Cảnh báo hạn sử dụng ---------- */
// Nhãn hạn sử dụng: quá hạn thì báo ĐÃ HẾT HẠN (không hiện số âm), hết
// hạn hôm nay thì báo rõ, còn lại đếm lùi theo ngày hiện tại.
function expiryLabel(daysLeft) {
  if (daysLeft < 0) return "ĐÃ HẾT HẠN";
  if (daysLeft === 0) return "hết hạn hôm nay";
  return `còn ${daysLeft} ngày`;
}
function expiringProducts() {
  const now = new Date(); now.setHours(0, 0, 0, 0);
  return DB.get().products.filter((p) => {
    if (!p.expiryDate || (p.stock || 0) <= 0) return false;
    const days = Math.round((new Date(p.expiryDate) - now) / 86400000);
    return days <= 30;
  }).map((p) => ({ ...p, daysLeft: Math.round((new Date(p.expiryDate) - now) / 86400000) }));
}
function checkExpiry() {
  const list = expiringProducts();
  updateNotifBadge();
  const box = $("#expiryAlert");
  if (list.length) {
    // Báo cả 2 nhóm: đã hết hạn trước, sắp hết hạn sau.
    const expired = list.filter((p) => p.daysLeft < 0);
    const soon = list.filter((p) => p.daysLeft >= 0);
    const tail = soon.length ? "Vui lòng thanh lý trước hạn." : "Vui lòng kiểm tra và xử lý sớm.";
    // Máy tính: mỗi mặt hàng 1 dòng cho đỡ rối, hiện đủ thông tin
    // (tên — trạng thái — tồn kho), nhóm ĐÃ HẾT HẠN trước, SẮP HẾT HẠN sau.
    const item = (p) => `<div class="expiry-item">${esc(p.name)} — ${expiryLabel(p.daysLeft)} (tồn ${DB.roundQty(p.stock)} ${esc(p.unit)})</div>`;
    const detailParts = [];
    if (expired.length) {
      detailParts.push(`<b>ĐÃ HẾT HẠN (${expired.length} mặt hàng):</b>`);
      expired.forEach((p) => detailParts.push(item(p)));
    }
    if (soon.length) {
      detailParts.push(`<b>Sắp hết hạn (${soon.length} mặt hàng, còn ≤ 30 ngày):</b>`);
      soon.forEach((p) => detailParts.push(item(p)));
    }
    detailParts.push(`<div class="expiry-tail">${tail}</div>`);
    // Điện thoại: giao diện nhỏ nên gom lại tối giản, mỗi loại 1 dòng,
    // chỉ tên mặt hàng (v93). Bản chi tiết được ẩn bằng CSS.
    const compactParts = [];
    if (expired.length) compactParts.push(`<div>⚠️ ĐÃ HẾT HẠN: ${expired.map((p) => esc(p.name)).join(", ")}</div>`);
    if (soon.length) compactParts.push(`<div>${expired.length ? "" : "⚠️ "}SẮP HẾT HẠN: ${soon.map((p) => esc(p.name)).join(", ")}</div>`);
    box.hidden = false;
    box.innerHTML = `<div class="expiry-detail">⚠️ ${detailParts.join("")}</div>` +
      `<div class="expiry-compact">${compactParts.join("")}</div>`;
  } else box.hidden = true;
}
// ---- Bảng thông báo khi bấm chuông (v66) ----
// Thông báo = cảnh báo HSD (quá hạn + sắp hết hạn ≤ 30 ngày), giống số trên
// chuông. Đã xem trong phiên đăng nhập này thì hết chấm xanh + tắt số trên
// chuông; đăng nhập mới (gõ mật khẩu) thì hiện lại nếu vẫn còn cảnh báo.
// Trạng thái đã xem lưu ở sessionStorage nên tải lại trang trong cùng phiên
// không làm thông báo hiện lại, còn đóng tab / đăng xuất rồi đăng nhập lại
// thì hiện lại.
const NOTIF_SEEN_KEY = "komati_notif_seen";
let notifSeen = new Set();
try { (JSON.parse(sessionStorage.getItem(NOTIF_SEEN_KEY) || "[]")).forEach((k) => notifSeen.add(k)); } catch (e) {}
function notifKey(p) { return `exp:${p.id}:${p.expiryDate}`; }
function saveNotifSeen() { try { sessionStorage.setItem(NOTIF_SEEN_KEY, JSON.stringify([...notifSeen])); } catch (e) {} }
function clearNotifSeen() { notifSeen = new Set(); try { sessionStorage.removeItem(NOTIF_SEEN_KEY); } catch (e) {} }
function unreadNotifs(list) { return list.filter((p) => !notifSeen.has(notifKey(p))); }
function updateNotifBadge() {
  const bell = $("#expiryCount");
  const n = unreadNotifs(expiringProducts()).length;
  bell.hidden = !n; bell.textContent = n;
}
function renderNotifPanel() {
  const list = expiringProducts();
  const unread = unreadNotifs(list);
  $("#notifList").innerHTML = list.length ? list.map((p) => {
    const isExp = p.daysLeft < 0;
    const sub = isExp
      ? `ĐÃ HẾT HẠN ngày ${dLabel(p.expiryDate)}`
      : (p.daysLeft === 0 ? `HSD ${dLabel(p.expiryDate)} · hết hạn hôm nay` : `HSD ${dLabel(p.expiryDate)} · còn ${p.daysLeft} ngày`);
    return `<div class="notif-item" data-pid="${p.id}"><span class="notif-ico">🔔</span>
      <div class="notif-body"><div class="notif-title">${esc(p.name)} còn ${DB.roundQty(p.stock)} ${esc(p.unit)}</div>
      <div class="notif-sub${isExp ? " expired" : ""}">${sub}</div></div>
      ${notifSeen.has(notifKey(p)) ? "" : `<span class="notif-dot"></span>`}</div>`;
  }).join("") : `<div class="notif-empty">Không có thông báo nào.</div>`;
  $("#notifTabDot").hidden = !unread.length;
}
function toggleNotifPanel(show) {
  const panel = $("#notifPanel");
  const willShow = typeof show === "boolean" ? show : panel.hidden;
  if (willShow) {
    renderNotifPanel();
    panel.hidden = false;
    // Mở ra xem là đã xem: hết chấm xanh + tắt số trên chuông trong phiên này.
    expiringProducts().forEach((p) => notifSeen.add(notifKey(p)));
    saveNotifSeen();
    updateNotifBadge();
  } else panel.hidden = true;
}
$("#expiryBell").addEventListener("click", (e) => { e.stopPropagation(); toggleNotifPanel(); });
$("#notifPanel").addEventListener("click", (e) => {
  const item = e.target.closest(".notif-item");
  if (!item) return;
  const p = DB.get().products.find((x) => x.id === item.dataset.pid);
  toggleNotifPanel(false);
  showView("products");
  if (p) { $("#productSearch").value = p.name; prodPage = 1; renderProducts(); }
});
document.addEventListener("click", (e) => {
  const panel = $("#notifPanel");
  if (!panel.hidden && !e.target.closest("#notifPanel") && !e.target.closest("#expiryBell")) toggleNotifPanel(false);
});

/* ---------- HÀNG HÓA ---------- */
let productSel = new Set();
// Phân trang tab Hàng hóa (v47): như tab Khách hàng — chỉ vẽ 50 dòng/trang.
let prodPage = 1;
const PROD_PAGE_SIZE = 50;
let prodPageIds = [];
let prodTotalPages = 1;
function filteredProducts() {
  const db = DB.get();
  const q = $("#productSearch").value;
  const cat = $("#productCategoryFilter").value;
  const catName = {};
  db.categories.forEach((c) => { catName[c.id] = c.name; });
  // Mặc định: mặt hàng mới tạo gần nhất lên đầu, theo ngày tạo
  // (createdAt). Xếp theo mã giảm dần như trước là sai khi mã không cùng
  // định dạng: mã cũ "SP0238" (4 số) xếp trên mã mới tự sinh "SP001033"
  // (6 số) và trên mã vạch "893..." vì so chuỗi, nên món mới nhập chìm
  // dưới hộp quà/giỏ quà cũ. Món chưa có ngày tạo (hàng nhập từ hệ thống
  // cũ) xếp cuối, vẫn theo mã giảm dần (v178-dev).
  return db.products.filter((p) =>
    (!cat || p.categoryId === cat) &&
    matchKeywords([p.name, p.code, catName[p.categoryId]], q))
    .sort((a, b) => {
      const ta = Date.parse(a.createdAt || "") || 0;
      const tb = Date.parse(b.createdAt || "") || 0;
      if (tb !== ta) return tb - ta;
      return String(b.code || "").localeCompare(String(a.code || ""));
    });
}
function renderProducts() {
  const db = DB.get();
  const sel = $("#productCategoryFilter");
  const cur = sel.value;
  sel.innerHTML = `<option value="">Tất cả nhóm hàng</option>` + db.categories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("");
  sel.value = cur;
  const list = filteredProducts();
  const totalQty = list.reduce((s, p) => s + (p.stock || 0), 0);
  const totalCost = list.reduce((s, p) => s + (p.stock || 0) * (p.costPrice || 0), 0);
  $("#productCount").innerHTML = `Tồn kho: <b>${fmtQty(totalQty)}</b> · Giá trị vốn: <b>${fmt(totalCost)}đ</b>`;
  const exp = expiringProducts();
  // Chỉ vẽ 1 trang (50 dòng) như tab Khách hàng.
  prodTotalPages = Math.max(1, Math.ceil(list.length / PROD_PAGE_SIZE));
  if (prodPage > prodTotalPages) prodPage = prodTotalPages;
  if (prodPage < 1) prodPage = 1;
  const pageList = list.slice((prodPage - 1) * PROD_PAGE_SIZE, prodPage * PROD_PAGE_SIZE);
  prodPageIds = pageList.map((p) => p.id);
  $("#productTable").innerHTML = pageList.map((p) => {
    const cat = db.categories.find((c) => c.id === p.categoryId);
    const isExp = exp.find((e) => e.id === p.id);
    const imgUrl = safeImgUrl(p.image);
    return `<tr>
      <td class="cb"><input type="checkbox" class="row-check" data-id="${p.id}" ${productSel.has(p.id) ? "checked" : ""}></td>
      <td>${esc(p.code)}</td>
      <td><div style="display:flex;gap:8px;align-items:center"><span class="thumb" style="flex:none">${imgUrl ? `<img src="${esc(imgUrl)}" alt="">` : "🖼️"}</span>
        <span><span class="pname">${esc(p.name)}</span>${p.isBundle ? ` <span class="badge badge-blue">Combo</span>` : ""}<br><span class="psub">${esc(p.unit)}${p.units.length ? " · +" + p.units.map((u) => u.name).join(", ") : ""}${p.isBundle ? " · chọn thành phần lúc bán" : ""}</span></span></div></td>
      <td><span class="pcat">${esc(cat ? cat.name : "")}</span></td>
      <td class="num">${fmt(p.price)}</td><td class="num">${p.isBundle ? `<span class="muted">—</span>` : fmt(p.costPrice)}</td>
      <td class="num">${p.isBundle ? `<span class="badge badge-blue">Combo</span>` : `${DB.roundQty(p.stock)} ${esc(p.unit)}`}</td>
      <td class="ctr">${p.expiryDate ? `<span class="badge ${isExp ? (isExp.daysLeft < 0 ? "badge-red" : "badge-amber") : "badge-green"}">${dLabel(p.expiryDate)}${isExp ? " · " + expiryLabel(isExp.daysLeft) : ""}</span>` : `<span class="muted">—</span>`}</td>
      <td style="white-space:nowrap">
        ${p.isBundle ? "" : `<button class="link-btn" data-act="stockin" data-id="${p.id}" type="button">Nhập hàng nhanh</button>`}
        <button class="link-btn" data-act="edit" data-id="${p.id}" type="button">Sửa</button>
        <button class="link-btn" data-act="del" data-id="${p.id}" type="button" style="color:var(--red)">Xóa</button>
      </td></tr>`;
  }).join("") || `<tr><td colspan="9" class="muted" style="text-align:center;padding:24px">Chưa có hàng hóa nào khớp tìm kiếm.</td></tr>`;
  updateBulkBar("products", productSel, "mặt hàng");
  // Thanh phân trang + trạng thái ô "chọn tất cả" theo trang đang xem.
  const pager = $("#prodPager");
  pager.hidden = !list.length;
  pager.innerHTML = !list.length ? "" : `<button type="button" data-page="first" ${prodPage <= 1 ? "disabled" : ""}>« Đầu</button>
    <button type="button" data-page="prev" ${prodPage <= 1 ? "disabled" : ""}>‹ Trước</button>
    <span class="pager-info">Trang ${prodPage} / ${prodTotalPages} · ${fmt(list.length)} mặt hàng</span>
    <button type="button" data-page="next" ${prodPage >= prodTotalPages ? "disabled" : ""}>Sau ›</button>
    <button type="button" data-page="last" ${prodPage >= prodTotalPages ? "disabled" : ""}>Cuối »</button>`;
  $("#checkAllProducts").checked = pageList.length > 0 && pageList.every((p) => productSel.has(p.id));
}
function updateBulkBar(kind, set, label) {
  const bar = $("#bulkBar" + kind[0].toUpperCase() + kind.slice(1));
  const txt = $("#bulk" + kind[0].toUpperCase() + kind.slice(1) + "Text");
  if (!bar) return;
  bar.hidden = set.size === 0;
  if (txt) txt.textContent = `Đã chọn ${set.size} ${label}`;
}
$("#productSearch").addEventListener("input", () => { prodPage = 1; renderProducts(); });
$("#prodPager").addEventListener("click", (e) => {
  const b = e.target.closest("[data-page]");
  if (!b || b.disabled) return;
  if (b.dataset.page === "first") prodPage = 1;
  if (b.dataset.page === "prev") prodPage = Math.max(1, prodPage - 1);
  if (b.dataset.page === "next") prodPage = Math.min(prodTotalPages, prodPage + 1);
  if (b.dataset.page === "last") prodPage = prodTotalPages;
  renderProducts();
});
// Quét mã vạch ở ô tìm kiếm Hàng hóa: quét xong điền mã vào ô tìm kiếm và lọc
// ra mặt hàng đó (không thêm vào hóa đơn như ở tab Bán hàng).
function handleProductScannedCode(code) {
  $("#productSearch").value = code;
  prodPage = 1;
  renderProducts();
  const found = DB.get().products.some((p) => p.code.toLowerCase() === String(code).toLowerCase());
  if (!found) notify(`Không tìm thấy mặt hàng có mã ${code}. Kiểm tra lại Mã hàng của sản phẩm.`);
}
$("#productScanBtn").addEventListener("click", () => openScanModal(handleProductScannedCode, "Đưa mã vạch vào khung hình để tìm hàng."));
$("#productCategoryFilter").addEventListener("change", () => { prodPage = 1; renderProducts(); });
$("#productTable").addEventListener("click", async (e) => {
  const cb = e.target.closest(".row-check");
  if (cb) {
    cb.checked ? productSel.add(cb.dataset.id) : productSel.delete(cb.dataset.id);
    $("#checkAllProducts").checked = prodPageIds.length > 0 && prodPageIds.every((id) => productSel.has(id));
    updateBulkBar("products", productSel, "mặt hàng"); return;
  }
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const p = DB.get().products.find((x) => x.id === btn.dataset.id);
  if (!p) return;
  if (btn.dataset.act === "edit") openProductForm(p);
  if (btn.dataset.act === "stockin") openStockIn(p);
  if (btn.dataset.act === "del") {
    if (await confirmBox("Xóa hàng hóa", `Xóa "${p.name}" khỏi cửa hàng?`)) {
      await DB.remove("products", p.id); productSel.delete(p.id);
      DB.logActivity(`Xóa mặt hàng "${p.name}"`, null, "🗑️");
      renderProducts();
    }
  }
});
$("#checkAllProducts").addEventListener("change", (e) => {
  // Chỉ chọn/bỏ chọn trang đang xem (trước đây chọn hết cả danh sách đã lọc).
  if (e.target.checked) prodPageIds.forEach((id) => productSel.add(id));
  else prodPageIds.forEach((id) => productSel.delete(id));
  renderProducts();
});
$("#bulkDeleteProducts").addEventListener("click", async () => {
  if (!productSel.size) return;
  if (await confirmBox("Xóa hàng hóa", `Xóa ${productSel.size} mặt hàng đã chọn?`)) {
    const n = productSel.size;
    for (const id of [...productSel]) await DB.remove("products", id);
    DB.logActivity(`Xóa ${n} mặt hàng`, null, "🗑️");
    productSel.clear(); renderProducts();
  }
});

function productFormHTML(p) {
  const db = DB.get();
  return `<h3>${p ? "Sửa hàng hóa" : "Tạo hàng hóa mới"}</h3>
  <form id="productForm">
    <div class="form-row">
      <label>Mã hàng<input name="code" type="text" value="${esc(p?.code || "")}" placeholder="Để trống để tự sinh"></label>
      <label>Nhóm hàng
        <span style="display:flex;gap:6px"><select name="categoryId" style="flex:1"><option value="" ${!p?.categoryId ? "selected" : ""}>— Chọn nhóm hàng —</option>${db.categories.map((c) => `<option value="${c.id}" ${p?.categoryId === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>
        <button type="button" class="btn btn-outline" id="addCategoryBtn" title="Thêm nhóm mới">+</button></span>
      </label>
    </div>
    <div id="pfDupWarn"></div>
    <label>Tên hàng<input name="name" type="text" required value="${esc(p?.name || "")}"></label>
    <label class="check"><input name="isBundle" type="checkbox" ${p?.isBundle ? "checked" : ""}> Gồm nhiều thành phần (Combo — đóng gói)</label>
    <p class="muted" style="margin:2px 0 8px">Giỏ quà làm theo đơn: không có tồn riêng, thành phần chọn lúc bán. Tick vào sẽ bỏ tồn kho/lô cũ.</p>
    <div class="pf-img-field">Ảnh hàng hóa
      <span class="file-row"><input type="file" id="productImageInput" accept="image/*" hidden>
      <button type="button" class="btn btn-outline" id="productImageBtn">Chọn ảnh</button>
      <span id="productImageName" class="muted">${p?.image ? "Đã có ảnh" : "Chưa có ảnh"}</span></span>
      <input type="hidden" name="image" value="">
    </div>
    <div id="productImagePrev" style="margin-top:6px"></div>
    <div class="form-row">
      <label>Giá vốn<input name="costPrice" type="text" inputmode="numeric" required value="${p?.costPrice != null ? fmt(p.costPrice) : ""}"></label>
      <label>Giá bán<input name="price" type="text" inputmode="numeric" required value="${p?.price != null ? fmt(p.price) : ""}"></label>
    </div>
    <div class="form-row">
      <label>Đơn vị tính cơ bản<input name="unit" type="text" required value="${esc(p?.unit || "Cái")}"></label>
      <label>Tồn kho hiện tại<input name="stock" type="number" min="0" step="any" value="${p?.stock ?? 0}"></label>
    </div>
    <div class="units-box">
      <label style="font-weight:700">Đơn vị tính phụ</label>
      <p class="muted" style="margin:2px 0 8px">VD: Thùng = 20 Kg, giá Thùng = giá bán × 20.</p>
      <div class="unit-row unit-head"><span>Tên gọi</span><span>SL</span><span>Số tiền</span><span></span></div>
      <div id="pfUnits"></div>
      <button type="button" class="btn btn-outline btn-sm" id="pfAddUnit">＋ Thêm đơn vị phụ</button>
    </div>
    <div class="lots-box">
      <label class="check" style="font-weight:700"><input name="hasLots" type="checkbox" ${((p?.lots?.length || 0) > 0 || p?.expiryDate) ? "checked" : ""}> Lô hàng &amp; hạn sử dụng</label>
      <div id="pfLotsWrap">
      <table class="tbl" style="min-width:0"><thead><tr><th>Mã lô</th><th>Hạn sử dụng</th><th class="num">Số lượng</th><th></th></tr></thead>
      <tbody id="pfLots"></tbody></table>
      <div class="form-row" style="margin-top:8px">
        <label>Mã lô mới<input id="pfLotCode" type="text" placeholder="VD: Lô A"></label>
        <label>HSD<input id="pfLotExp" type="date"></label>
        <label>Số lượng<input id="pfLotQty" type="number" min="0" step="any"></label>
      </div>
      <button type="button" class="btn btn-outline btn-sm" id="pfAddLot">＋ Thêm lô</button>
      <p class="muted" id="pfLotTotal" style="margin:8px 0 0"></p>
      </div>
    </div>
    <div class="modal-actions">
      <button type="button" class="btn btn-outline" id="pfCancel">Hủy</button>
      <button type="submit" class="btn btn-primary">Lưu hàng hóa</button>
    </div>
  </form>`;
}
// Nén ảnh hàng hóa trước khi lưu: ảnh chụp điện thoại vài MB mà lưu nguyên
// dạng base64 sẽ vượt giới hạn 1 MiB/document của Firestore nên set() bị
// từ chối — đó là lý do lưu hàng hóa hay báo lỗi. Thu về tối đa 800px,
// JPEG 0.8 (thường dưới 200KB); nền trắng lót dưới ảnh trong suốt.
function compressImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        URL.revokeObjectURL(url);
        const scale = Math.min(1, 800 / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const cv = document.createElement("canvas");
        cv.width = w; cv.height = h;
        const ctx = cv.getContext("2d");
        ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(cv.toDataURL("image/jpeg", 0.8));
      } catch (e) { reject(e); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Không đọc được ảnh.")); };
    img.src = url;
  });
}
function openProductForm(p, opts) {
  // opts.code: điền sẵn mã (mở từ phiếu nhập khi quét mã chưa có);
  // opts.onSaved/onCancel: quay lại phiếu nhập sau khi lưu/hủy (v176-dev).
  opts = opts || {};
  const card = openModal(productFormHTML(p), true);
  let imageData = p?.image || "";
  // Xem trước ảnh + nút ✕ để xóa ảnh (tải nhầm thì bấm ✕ rồi chọn ảnh
  // mới). Khung xem trước đặt ngoài <label> để bấm ✕ không vô tình mở
  // lại hộp chọn file.
  function drawImagePreview() {
    const safeUrl = safeImgUrl(imageData);
    $("#productImagePrev", card).innerHTML = safeUrl
      ? `<span class="pf-img-prev"><img src="${esc(safeUrl)}" alt="Ảnh hàng hóa"><button type="button" id="productImageRemove" title="Xóa ảnh">✕</button></span>`
      : "";
    const rm = $("#productImageRemove", card);
    if (rm) rm.onclick = () => {
      imageData = "";
      $("#productImageInput", card).value = "";
      $("#productImageName", card).textContent = "Chưa có ảnh";
      drawImagePreview();
    };
  }
  drawImagePreview();
  let formLots = (p?.lots || []).map((l) => ({ ...l }));
  const unitVal = () => (card.querySelector('[name="unit"]')?.value || "Cái");
  function drawLots() {
    $("#pfLots", card).innerHTML = formLots.map((l, i) => `<tr><td>${esc(l.code)}</td><td>${l.expiryDate ? dLabel(l.expiryDate) : "—"}</td><td class="num">${l.qty}</td><td><button type="button" class="btn btn-ghost btn-sm" data-lotrm="${i}" style="color:var(--red)">✕</button></td></tr>`).join("") || `<tr><td colspan="4" class="muted">Chưa có lô nào — hàng không theo dõi hạn sử dụng.</td></tr>`;
    const total = formLots.reduce((s, l) => s + (parseFloat(l.qty) || 0), 0);
    $("#pfLotTotal", card).textContent = `Tồn kho = tổng các lô: ${total} ${unitVal()}`;
    const stockInput = card.querySelector('[name="stock"]');
    // Chỉ khóa ô Tồn kho khi đang bật theo dõi lô VÀ đã có lô; tắt ô tích
    // thì mở lại ô Tồn kho với đúng tổng cũ (lưu sẽ giữ nguyên số đó).
    stockInput.disabled = hasLotsBox.checked && formLots.length > 0;
    if (formLots.length) stockInput.value = total;
  }
  // Ô tích "Lô hàng & HSD": tắt thì ẩn toàn bộ nội dung lô bên dưới cho
  // gọn màn hình; bật lại thì hiện ra, các lô đã nhập vẫn còn nguyên
  // (chỉ khi bấm Lưu mới chốt việc bỏ lô).
  const hasLotsBox = card.querySelector('[name="hasLots"]');
  function syncLotsUI() {
    $("#pfLotsWrap", card).style.display = hasLotsBox.checked ? "" : "none";
    drawLots();
  }
  hasLotsBox.addEventListener("change", syncLotsUI);
  syncLotsUI();
  // Đổi đơn vị tính cơ bản thì bước nhảy của ô Tồn kho và ô Số lượng lô
  // đổi theo: hàng cân (Kg) từng 0.1, hàng đếm (Hộp, Lon...) từng 1.
  // Min vẫn là 0 (0 là thấp nhất, không về âm được).
  const unitInput = card.querySelector('[name="unit"]');
  function syncQtySteps() {
    const s = compQtyStep(unitVal()).step;
    const st = card.querySelector('[name="stock"]');
    if (st) st.step = s;
    const lq = card.querySelector("#pfLotQty");
    if (lq) lq.step = s;
    card.querySelectorAll(".pu-factor").forEach((inp) => { inp.step = s; });
  }
  if (unitInput) unitInput.addEventListener("input", syncQtySteps);
  // --- Đơn vị tính phụ: 3 ô Tên gọi / Số lượng / Số tiền ---
  // Số tiền là ước lượng = giá bán × SL, admin sửa tay được (10/12).
  // Hàng đã lưu mà số tiền khác ước lượng thì coi là đã sửa tay trước
  // đó nên app không tự tính lại nữa.
  let formUnits = (p?.units || []).map((u) => ({
    ...u,
    manual: u.price != null && u.price > 0 && Math.round(u.price) !== Math.round((p?.price || 0) * (parseFloat(u.factor) || 0)),
  }));
  const basePrice = () => readMoneyField(card.querySelector('[name="price"]'));
  function drawUnits() {
    const baseUnit = unitVal();
    $("#pfUnits", card).innerHTML = formUnits.map((u, i) => `<div class="unit-row">
      <input type="text" class="pu-name" data-i="${i}" placeholder="Tên gọi (VD: Thùng)" value="${esc(u.name)}">
      <span class="unit-qty-wrap"><input type="number" class="pu-factor" data-i="${i}" min="0" step="any" placeholder="SL" value="${u.factor ?? ""}"><span class="unit-label">${esc(baseUnit)}</span></span>
      <input type="text" class="pu-price" data-i="${i}" inputmode="numeric" value="${fmt(u.price != null ? Math.round(u.price) : Math.round((basePrice() || 0) * (parseFloat(u.factor) || 0)))}">
      <button type="button" class="btn btn-ghost btn-sm" data-unitrm="${i}" style="color:var(--red)">✕</button>
    </div>`).join("") || `<p class="muted">Chưa có đơn vị phụ.</p>`;
  }
  function syncUnitPrices() {
    // Giá đơn vị phụ = giá bán × số lượng (ước lượng tự nhân). Hàng nào
    // admin đã sửa tay thì giữ nguyên số của admin, không tính lại.
    formUnits.forEach((u, i) => {
      if (u.manual) return;
      const price = Math.round((basePrice() || 0) * (parseFloat(u.factor) || 0));
      u.price = price;
      const inp = card.querySelector(`.pu-price[data-i="${i}"]`);
      if (inp) inp.value = fmt(price);
    });
  }
  drawUnits();
  // --- Combo: tick "Gồm nhiều thành phần" thì nhóm tự về "Combo - đóng gói",
  // ẩn Giá vốn / Tồn kho / Đơn vị phụ / Lô hàng (giỏ không có tồn riêng,
  // giá vốn tính từ thành phần lúc bán).
  const bundleBox = card.querySelector('[name="isBundle"]');
  const catSel = card.querySelector('[name="categoryId"]');
  async function ensureComboCategory() {
    const db = DB.get();
    let cat = db.categories.find((c) => c.name === "Combo - đóng gói");
    if (!cat) { cat = { id: DB.uid("cat"), name: "Combo - đóng gói" }; await DB.put("categories", cat); }
    return cat;
  }
  async function syncBundleUI() {
    const on = bundleBox.checked;
    catSel.disabled = on;
    if (on) {
      const cat = await ensureComboCategory();
      if (![...catSel.options].some((o) => o.value === cat.id)) catSel.innerHTML += `<option value="${cat.id}">${esc(cat.name)}</option>`;
      catSel.value = cat.id;
    }
    const hideLabel = (name) => { const inp = card.querySelector(`[name="${name}"]`); if (inp) inp.closest("label").style.display = on ? "none" : ""; };
    hideLabel("costPrice");
    hideLabel("stock");
    // Ô Giá vốn đang required: ẩn đi mà không gỡ required thì form mới
    // không lưu được (trình duyệt chặn vì ô trống).
    const costInp = card.querySelector('[name="costPrice"]');
    if (costInp) costInp.required = !on;
    const lotsBox = card.querySelector(".lots-box");
    if (lotsBox) lotsBox.style.display = on ? "none" : "";
    const unitsBox = card.querySelector(".units-box");
    if (unitsBox) unitsBox.style.display = on ? "none" : "";
  }
  bundleBox.addEventListener("change", syncBundleUI);
  syncBundleUI();
  $("#pfUnits", card).addEventListener("input", (e) => {
    const nm = e.target.closest(".pu-name");
    if (nm) { formUnits[+nm.dataset.i].name = nm.value; return; }
    const pr = e.target.closest(".pu-price");
    if (pr) {
      const u = formUnits[+pr.dataset.i];
      fmtMoneyField(pr); // gõ 80000 → hiện "80.000"
      u.price = readMoneyField(pr);
      u.manual = true; // đã sửa tay: app không tự tính lại nữa
      return;
    }
    const fc = e.target.closest(".pu-factor");
    if (fc) {
      const u = formUnits[+fc.dataset.i];
      u.factor = parseFloat(fc.value) || 0;
      if (u.manual) return; // số tiền đã sửa tay thì đổi SL cũng không tính lại
      const price = Math.round((basePrice() || 0) * u.factor);
      u.price = price;
      const inp = card.querySelector(`.pu-price[data-i="${fc.dataset.i}"]`);
      if (inp) inp.value = fmt(price);
    }
  });
  $("#pfUnits", card).addEventListener("click", (e) => {
    const b = e.target.closest("[data-unitrm]");
    if (!b) return;
    formUnits.splice(+b.dataset.unitrm, 1);
    drawUnits();
  });
  $("#pfAddUnit", card).onclick = () => { formUnits.push({ name: "", factor: 0, price: 0 }); drawUnits(); };
  // Ô tiền Giá vốn / Giá bán: gõ 135000 → hiện "135.000" (dấu chấm phân
  // cách nghìn, dễ nhìn trên điện thoại). Đọc bằng readMoneyField, KHÔNG
  // dùng moneyInput vì nó đọc "135.000" thành 135.
  const costInp = card.querySelector('[name="costPrice"]');
  const priceInp = card.querySelector('[name="price"]');
  costInp.addEventListener("input", () => fmtMoneyField(costInp));
  priceInp.addEventListener("input", () => { fmtMoneyField(priceInp); syncUnitPrices(); });
  $("#pfLots", card).addEventListener("click", (e) => {
    const b = e.target.closest("[data-lotrm]");
    if (!b) return;
    formLots.splice(+b.dataset.lotrm, 1);
    drawLots();
  });
  $("#pfAddLot", card).onclick = () => {
    const code = $("#pfLotCode", card).value.trim();
    const exp = $("#pfLotExp", card).value || null;
    const qty = parseFloat($("#pfLotQty", card).value) || 0;
    if (!code) { notify("Nhập mã lô (VD: Lô A)."); return; }
    if (qty <= 0) { notify("Nhập số lượng lô lớn hơn 0."); return; }
    formLots.push({ id: DB.uid("lo"), code, expiryDate: exp, qty });
    $("#pfLotCode", card).value = ""; $("#pfLotExp", card).value = ""; $("#pfLotQty", card).value = "";
    drawLots();
  };
  card.querySelector('[name="unit"]').addEventListener("input", () => { drawLots(); drawUnits(); });
  // Cảnh báo trùng mã hàng / mã vạch ngay khi gõ xong (quét mã vạch cũng vậy).
  const codeInput = card.querySelector('[name="code"]');
  const showCodeDup = () => {
    const dup = findProductByCode(DB.get(), codeInput.value, p?.id);
    $("#pfDupWarn", card).innerHTML = dup ? `<div class="alert alert-warn">Mã <b>${esc(codeInput.value.trim())}</b> đã có mặt hàng: <b>${esc(dup.name)}</b> — giá bán ${fmt(dup.price)}đ, tồn ${DB.roundQty(dup.stock)} ${esc(dup.unit)}.<br>Quét mã vạch trùng sẽ hiện mặt hàng đã lưu, không tạo trùng.</div>
    <div style="margin-top:8px"><button type="button" class="btn btn-outline" id="pfOpenDup">Mở mặt hàng này</button></div>` : "";
    const b = $("#pfOpenDup", card);
    if (b) b.onclick = () => { closeModal(); openProductForm(dup, opts); };
  };
  codeInput.addEventListener("change", showCodeDup);
  // Điền sẵn mã vừa quét (mở từ phiếu nhập): hiện cảnh báo ngay nếu mã đã có.
  if (opts.code) { codeInput.value = opts.code; codeInput.dispatchEvent(new Event("change")); }
  $("#productImageBtn", card).onclick = () => $("#productImageInput", card).click();
  $("#productImageInput", card).onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const dataUrl = await compressImageFile(f);
      // Ảnh sau nén vẫn quá lớn thì không nhận (document Firestore giới
      // hạn 1 MiB; để dư chỗ cho các trường khác nên chặn ở 700KB).
      if (dataUrl.length > 700 * 1024) { notify("Ảnh quá lớn, chọn ảnh nhỏ hơn (ảnh sau khi nén vẫn trên 700KB)."); return; }
      imageData = dataUrl;
      $("#productImageName", card).textContent = f.name;
      drawImagePreview();
    } catch (err) {
      console.error("Nén ảnh thất bại:", err);
      notify("Không đọc được ảnh này, chọn ảnh khác.");
    }
  };
  $("#addCategoryBtn", card).onclick = async () => {
    const name = prompt("Tên nhóm hàng mới:");
    if (!name || !name.trim()) return;
    const cat = { id: DB.uid("cat"), name: name.trim() };
    await DB.put("categories", cat);
    const sel = card.querySelector('[name="categoryId"]');
    sel.innerHTML += `<option value="${cat.id}" selected>${esc(cat.name)}</option>`;
    sel.value = cat.id;
  };
  $("#pfCancel", card).onclick = () => { closeModal(); if (opts.onCancel) opts.onCancel(); };
  // Chặn bấm Lưu 2 lần: nút Lưu + Hủy bị khóa và hiện "Đang lưu…" trong
  // lúc ghi Firestore (1-3 giây). Trước đây nút vẫn bấm được nên mỗi lần
  // bấm lại tạo thêm 1 mặt hàng mới (mã tự sinh khác nhau nên không bị
  // chặn trùng mã) — Sếp thấy 1 mặt hàng bị lưu rất nhiều lần.
  let pfSaving = false;
  $("#productForm", card).onsubmit = async (e) => {
    e.preventDefault();
    if (pfSaving) return;
    const fd = new FormData(e.target);
    const baseP = readMoneyField(card.querySelector('[name="price"]'));
    const units = formUnits.filter((u) => (u.name || "").trim()).map((u) => ({
      name: u.name.trim(),
      factor: parseFloat(u.factor) || 1,
      // Số tiền đơn vị phụ là ước lượng (giá bán × SL); admin sửa tay
      // thì lấy số đã sửa, xóa trống ô tiền thì tính lại ước lượng.
      price: (u.manual && u.price > 0) ? Math.round(u.price) : Math.round(baseP * (parseFloat(u.factor) || 0)),
    }));
    const db = DB.get();
    let code = (fd.get("code") || "").trim();
    if (!code) {
      // Tự sinh mã chưa từng dùng (tránh trùng khi đã xóa hàng trước đó).
      let n = db.products.length + 1;
      do { code = "SP" + String(n).padStart(6, "0"); n++; } while (db.products.some((x) => x.code === code));
    }
    const dup = findProductByCode(db, code, p?.id);
    if (dup) { showCodeDup(); notify("Mã hàng này đã tồn tại. Mở mặt hàng đã lưu để sửa thay vì tạo mới."); return; }
    // Chặn lưu khi lô đang nhập dở mà thiếu số lượng: đã gõ mã lô hoặc HSD
    // nhưng chưa nhập số lượng thì lô không lưu được (nút Thêm lô và tính
    // năng tự thêm lô khi lưu đều yêu cầu số lượng > 0) — báo để nhập đủ
    // số lượng rồi bấm Lưu, thay vì lưu mất lô mà không hay.
    if (fd.get("isBundle") !== "on" && hasLotsBox.checked) {
      const pendCode = $("#pfLotCode", card).value.trim();
      const pendExp = $("#pfLotExp", card).value || "";
      const pendQty = parseFloat($("#pfLotQty", card).value) || 0;
      if ((pendCode || pendExp) && pendQty <= 0) { notify("Chưa thêm số lượng lô."); return; }
    }
    // Tạo mới: ô Nhóm hàng để trống, chưa chọn thì không lưu được (10/12).
    // Combo thì nhóm tự về "Combo - đóng gói" nên không cần chọn.
    if (fd.get("isBundle") !== "on" && !fd.get("categoryId")) { notify("Chưa nhập nhóm hàng."); return; }
    pfSaving = true;
    const saveBtn = card.querySelector('#productForm button[type="submit"]');
    const cancelBtn = $("#pfCancel", card);
    saveBtn.disabled = true; cancelBtn.disabled = true;
    const saveText = saveBtn.textContent;
    saveBtn.textContent = "Đang lưu…";
    try {
      const isBundle = fd.get("isBundle") === "on";
      let categoryId = fd.get("categoryId");
      if (isBundle) { const cat = await ensureComboCategory(); categoryId = cat.id; }
      // Tự thêm lô đang nhập dở (đã gõ mã lô + HSD + số lượng mà chưa bấm
      // "＋ Thêm lô") để không mất hạn sử dụng khi bấm Lưu. Hay gặp khi
      // tạo hàng mới: gõ HSD xong bấm Lưu luôn mà quên bấm Thêm lô thì
      // lô chưa vào danh sách nên HSD bị mất, vào lại không thấy HSD và
      // cũng không báo ngày cận date.
      if (!isBundle && hasLotsBox.checked) {
        const pendCode = $("#pfLotCode", card).value.trim();
        const pendExp = $("#pfLotExp", card).value || null;
        const pendQty = parseFloat($("#pfLotQty", card).value) || 0;
        if (pendCode && pendQty > 0) {
          formLots.push({ id: DB.uid("lo"), code: pendCode, expiryDate: pendExp, qty: pendQty });
        }
      }
      // Tắt ô tích "Lô hàng & HSD" thì lưu không còn lô nào (hết theo dõi
      // hạn sử dụng); tồn kho giữ nguyên số ở ô "Tồn kho hiện tại".
      const lots = (isBundle || !hasLotsBox.checked) ? [] : formLots.map((l) => ({ ...l }));
      const stock = isBundle ? 0 : (lots.length ? lots.reduce((s, l) => s + (parseFloat(l.qty) || 0), 0) : (parseFloat(fd.get("stock")) || 0));
      const exps = lots.filter((l) => (parseFloat(l.qty) || 0) > 0 && l.expiryDate).map((l) => l.expiryDate).sort();
      const item = {
        id: p?.id || DB.uid("sp"),
        code,
        name: fd.get("name").trim(),
        categoryId,
        image: imageData,
        costPrice: isBundle ? 0 : readMoneyField(card.querySelector('[name="costPrice"]')),
        price: readMoneyField(card.querySelector('[name="price"]')),
        unit: fd.get("unit").trim(),
        units: isBundle ? [] : units,
        lots,
        stock,
        expiryDate: isBundle ? null : (exps.length ? exps[0] : null),
      };
      if (isBundle) item.isBundle = true;
      // Giữ vị trí đã sắp xếp trên web bán hàng (shopOrder, v177-dev):
      // form không có ô này, trước đây lưu lại là mất vị trí nên món rơi
      // xuống cuối nhóm. Chỉ giữ khi đã là số (Firestore cấm ghi undefined).
      if (p && typeof p.shopOrder === "number") item.shopOrder = p.shopOrder;
      // Giữ nguyên thời gian tạo khi sửa; mặt hàng mới thì ghi thời gian tạo
      // để màn hình Bán hàng xếp mới nhất trước.
      if (!p) item.createdAt = new Date().toISOString();
      else if (p.createdAt) item.createdAt = p.createdAt;
      await DB.put("products", item);
      if (p) notifyStockChange(item, p.stock || 0, item.stock || 0, "edit");
      // Tạo mới: có số lượng thì báo ngay (số lượng × giá vốn); số lượng
      // bằng 0 thì không báo (10/12).
      else if ((item.stock || 0) > 0) notifyStockChange(item, 0, item.stock || 0, "create");
      closeModal(); renderProducts();
      notify(`Đã lưu hàng hóa "${item.name}".`);
      if (opts.onSaved) opts.onSaved(item);
    } catch (err) {
      // Lưu dở: mở nút lại để thử lại, form vẫn còn. Ghi rõ lỗi thật ra
      // console và hiện luôn trong thông báo để biết là lỗi mạng, lỗi
      // quyền hay ảnh quá lớn — trước đây chỉ báo chung "kiểm tra mạng"
      // nên không ai biết lỗi thật là gì.
      pfSaving = false;
      saveBtn.disabled = false; cancelBtn.disabled = false;
      saveBtn.textContent = saveText;
      console.error("Lưu hàng hóa thất bại:", err);
      notify(`Lưu hàng hóa chưa xong (${(err && err.message) || "lỗi không rõ"}). Kiểm tra mạng rồi bấm Lưu lại.`);
    }
  };
}
$("#addProductBtn").addEventListener("click", () => openProductForm(null));

// Ghi sự kiện thay đổi tồn kho để Cloud Function đẩy thông báo về máy
// Quản trị (Sếp 09/12): chỉ khi số lượng thật sự thay đổi qua Nhập hàng
// nhanh hoặc Sửa hàng hóa (bán hàng trừ tồn thì không báo). amount =
// |delta| × giá vốn hiện tại (làm tròn đồng). Thông báo không chặn lưu:
// ghi lỗi thì chỉ ghi console, hàng đã lưu vẫn giữ nguyên.
async function notifyStockChange(p, oldStock, newStock, source) {
  try {
    if (!p || p.isBundle || !DB.isFirebase()) return;
    const delta = DB.roundQty((newStock || 0) - (oldStock || 0));
    if (!delta) return;
    const cost = Math.round(p.costPrice || 0);
    const amount = Math.round(Math.abs(delta) * cost);
    const qty = fmtQty(Math.abs(delta));
    let kind, body;
    if (source === "create") {
      // Tạo mới có số lượng: báo là hàng mới, tiền = số lượng × giá vốn.
      kind = "increase";
      body = `${p.name} vừa được tạo mới (+${qty} ${p.unit}) (+${fmt(amount)}đ)`;
    } else if (delta < 0 && (newStock || 0) <= 0) {
      kind = "toZero";
      body = `${p.name} đã được điều chỉnh về 0, -${fmt(amount)}đ`;
    } else if (delta > 0) {
      kind = "increase";
      body = `${p.name} vừa thay đổi (+${qty} ${p.unit}) (+${fmt(amount)}đ)`;
    } else {
      kind = "decrease";
      body = `${p.name} vừa thay đổi (-${qty} ${p.unit}) (${fmt(amount)}đ)`;
    }
    const me = Auth.me() || {};
    await DB.put("stockChanges", {
      id: DB.uid("sc"), productId: p.id, code: p.code || "", name: p.name,
      unit: p.unit || "", oldQty: oldStock || 0, newQty: newStock || 0,
      deltaQty: delta, costPrice: cost, amount, kind,
      title: "Hàng hóa thay đổi", body,
      createdBy: me.username || "", createdByRole: me.role || "",
      source, createdAt: new Date().toISOString(),
    });
    // Gọi function ngay để đẩy trong vài giây (chỉ chạy trên bản chính komati-31dc0,
    // tuyệt đối không gọi từ bản dev).
    if (window.KOMATI_FIREBASE_CONFIG && window.KOMATI_FIREBASE_CONFIG.projectId === "komati-31dc0") {
      fetch("https://asia-southeast1-komati-31dc0.cloudfunctions.net/checkNewOrders", { method: "GET" }).catch(() => {});
    }
  } catch (e) { console.warn("Ghi sự kiện thay đổi tồn kho chưa được:", e); }
}

function openStockIn(p) {
  // Nhập hàng nhanh 1 lô (v108, bản chính): hàng đầu = Số lượng / Đơn giá /
  // Thành tiền (tự tính); dòng dưới giống Nhập hàng ở tab Hàng hóa — ô tích
  // "Hàng có HSD" mờ sẵn, tích vào thì chọn lô (lô đã có hoặc Thêm lô mới)
  // + chọn ngày hết hạn. Trái cây không HSD thì để trống ô tích là nhập
  // thường (cộng vào lô không HSD hoặc tăng tồn thẳng như trước).
  const hsdLots = (p.lots || []).filter((x) => x.expiryDate);
  const st = { qty: 1, cost: p.costPrice || 0, hasHSD: false, lotId: "", lot: "", expiry: "" };
  const step = compQtyStep(p.unit).step;
  const lotAreaHTML = () => {
    if (!st.hasHSD) return "";
    let inner = `<label class="si-lot-label">Lô<select class="si-lot-sel">
      <option value="">— Chọn lô —</option>
      ${hsdLots.map((lot) => `<option value="${lot.id}" ${lot.id === st.lotId ? "selected" : ""}>${esc(lot.code)} · HSD ${fmtHSD(lot.expiryDate)} · Còn ${fmtQty(lot.qty)} ${esc(p.unit)}</option>`).join("")}
      <option value="__new__" ${st.lotId === "__new__" ? "selected" : ""}>＋ Thêm lô mới</option>
    </select></label>`;
    if (st.lotId === "__new__") inner += `<label>Tên lô<input type="text" class="si-lot-new" placeholder="VD: Lô 3" value="${esc(st.lot)}"></label>
      <label>Hạn sử dụng<input type="date" class="si-expiry" value="${st.expiry}"></label>`;
    else if (st.lotId) inner += `<span class="muted">HSD ${fmtHSD(st.expiry)}</span>`;
    return inner;
  };
  const card = openModal(`<h3>Nhập hàng nhanh — ${esc(p.name)}</h3>
    <form id="stockInForm" novalidate>
      <div class="si-row" style="border-bottom:none;padding-top:0">
        <div class="qi-main">
          <label>Số lượng<input type="number" class="qi-qty" min="0" step="${step}" value="1"></label>
          <label>Đơn giá<input type="text" inputmode="numeric" class="qi-cost" value="${fmt(st.cost)}"></label>
          <label>Thành tiền<span class="qi-amt" id="qiAmt">${fmt(st.qty * st.cost)}đ</span></label>
        </div>
        <div class="si-lotrow off" id="qiLotRow">
          <label class="si-hsd-check"><input type="checkbox" class="qi-has-hsd"> Hàng có HSD</label>
          <span id="qiLotArea"></span>
        </div>
      </div>
      <label style="margin-top:8px">Ghi chú<input name="note" type="text" placeholder="VD: Nhập từ nhà cung cấp…"></label>
      <p class="muted">Chỉ tăng tồn kho và ghi nhận giá nhập, hạn sử dụng — không ghi phiếu chi vào Sổ quỹ.</p>
      <div class="modal-actions"><button type="button" class="btn btn-outline" id="siCancel">Hủy</button>
      <button type="submit" class="btn btn-primary">Nhập kho</button></div>
    </form>`);
  const updAmt = () => { const el = $("#qiAmt", card); if (el) el.textContent = fmt((Number(st.qty) || 0) * (Number(st.cost) || 0)) + "đ"; };
  const renderLotRow = () => {
    const row = $("#qiLotRow", card);
    if (!row) return;
    row.classList.toggle("off", !st.hasHSD);
    row.innerHTML = `<label class="si-hsd-check"><input type="checkbox" class="qi-has-hsd" ${st.hasHSD ? "checked" : ""}> Hàng có HSD</label><span id="qiLotArea">${lotAreaHTML()}</span>`;
  };
  $("#siCancel", card).onclick = () => closeModal();
  card.addEventListener("input", (e) => {
    if (e.target.classList.contains("qi-qty")) { st.qty = parseFloat(e.target.value) || 0; updAmt(); }
    if (e.target.classList.contains("qi-cost")) { fmtMoneyField(e.target); st.cost = readMoneyField(e.target); updAmt(); }
    if (e.target.classList.contains("si-lot-new")) st.lot = e.target.value;
    if (e.target.classList.contains("si-expiry")) st.expiry = e.target.value || "";
  });
  card.addEventListener("change", (e) => {
    // Tích "Hàng có HSD" thì dòng lô sáng lên để chọn lô; bỏ tích thì dòng
    // mờ lại và lô/HSD đã chọn bị xóa (không ghi vào kho).
    if (e.target.classList.contains("qi-has-hsd")) {
      st.hasHSD = e.target.checked;
      if (!st.hasHSD) { st.lotId = ""; st.lot = ""; st.expiry = ""; }
      renderLotRow();
      return;
    }
    // Chọn lô: lô đã có thì lấy luôn HSD gắn với lô đó; "Thêm lô mới"
    // thì mở ô đặt tên lô + chọn HSD cho lô mới đó.
    if (e.target.classList.contains("si-lot-sel")) {
      const v = e.target.value;
      if (v === "__new__") { st.lotId = "__new__"; st.lot = ""; st.expiry = ""; }
      else if (v) {
        const lot = hsdLots.find((x) => x.id === v);
        st.lotId = v; st.lot = lot ? lot.code : ""; st.expiry = lot ? (lot.expiryDate || "") : "";
      } else { st.lotId = ""; st.lot = ""; st.expiry = ""; }
      renderLotRow();
      if (v === "__new__") {
        const inp = card.querySelector(".si-lot-new");
        if (inp) inp.focus();
      }
    }
  });
  $("#stockInForm", card).onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const note = fd.get("note") || "";
    if (!(Number(st.qty) > 0)) { notify("Nhập số lượng lớn hơn 0."); return; }
    if (Number(st.cost) < 0) { notify("Giá nhập không được âm."); return; }
    if (st.hasHSD) {
      if (!st.lotId) { notify(`Chọn lô cho ${p.name} (hoặc chọn Thêm lô mới).`); return; }
      if (st.lotId === "__new__" && !st.expiry) { notify(`Chọn hạn sử dụng cho lô mới của ${p.name}.`); return; }
    }
    // Chỉ ghi lô/HSD khi đã tích "Hàng có HSD"; không tích thì nhập thường.
    const oldStock = p.stock || 0;
    const lotCode = siApplyStockIn(p, st.qty, st.hasHSD ? (st.expiry || null) : null, st.hasHSD ? (st.lot || "").trim() : "");
    await DB.put("stockIns", { id: DB.uid("si"), productId: p.id, name: p.name, qty: st.qty, cost: st.cost, lotCode: lotCode || "", expiryDate: st.hasHSD ? (st.expiry || null) : null, date: todayStr(), time: new Date().toISOString(), note });
    await DB.put("products", p);
    notifyStockChange(p, oldStock, p.stock || 0, "stockin");
    DB.logActivity(`Nhập kho ${st.qty} ${p.unit} ${p.name}`, st.qty * st.cost, "📥");
    closeModal(); renderProducts();
  };
}

// Chữ cái cho mã lô tự sinh: 1 -> A, 2 -> B, ..., 26 -> Z, 27 -> AA, 28 -> AB...
function lotLetter(n) {
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

// Mã lô tự sinh tiếp theo (Lô A, Lô B, ...), tránh trùng mã lô nhân viên đã gõ tay.
function nextLotCode(p) {
  let n = p.lots.length + 1;
  while (p.lots.some((l) => String(l.code || "").trim().toLowerCase() === ("lô " + lotLetter(n)).toLowerCase())) n++;
  return "Lô " + lotLetter(n);
}

// Nhập kho 1 dòng: tăng tồn; nếu có HSD thì ghi vào lô mới (hàng quản lý
// theo lô) hoặc thẳng vào mặt hàng (hàng không có lô). Tồn kho và HSD của
// mặt hàng có lô luôn được tính lại từ các lô qua DB.recalcStock.
// lotCode: mã lô nhân viên gõ (trống = tự sinh "Lô A"); gõ trùng mã lô đã
// có thì cộng dồn vào lô đó thay vì tạo lô trùng mã. Trả về mã lô đã dùng
// ("" khi hàng không quản lý theo lô).
function siApplyStockIn(p, qty, expiryDate, lotCode) {
  if (!p) return "";
  if (Array.isArray(p.lots) && p.lots.length) {
    const code = String(lotCode || "").trim();
    const existing = code ? p.lots.find((l) => String(l.code || "").trim().toLowerCase() === code.toLowerCase()) : null;
    if (existing) {
      existing.qty = (parseFloat(existing.qty) || 0) + qty;
      if (expiryDate && !existing.expiryDate) existing.expiryDate = expiryDate;
      DB.recalcStock(p);
      return existing.code;
    }
    if (expiryDate) {
      const c = code || nextLotCode(p);
      p.lots.push({ id: DB.uid("lo"), code: c, expiryDate, qty });
      DB.recalcStock(p);
      return c;
    }
    const open = p.lots.find((l) => !l.expiryDate);
    if (open) { open.qty = (parseFloat(open.qty) || 0) + qty; DB.recalcStock(p); return open.code; }
    const c = code || nextLotCode(p);
    p.lots.push({ id: DB.uid("lo"), code: c, expiryDate: null, qty });
    DB.recalcStock(p);
    return c;
  }
  // Hàng chưa có lô nào nhưng lần nhập này có lô/HSD: tạo lô thật luôn để
  // lúc bán chọn được lô ngay (trước đây chỉ tăng tồn + ghi HSD lên mặt
  // hàng nên ô chọn lô ở Bán hàng không hiện). Tồn cũ (không rõ HSD) giữ
  // trong 1 lô không HSD riêng để không mất số lượng.
  const code = String(lotCode || "").trim();
  if (expiryDate || code) {
    const newLot = { id: DB.uid("lo"), code: code || "Lô A", expiryDate: expiryDate || null, qty };
    const lots = [newLot];
    const oldStock = p.stock || 0;
    if (oldStock > 0) lots.push({ id: DB.uid("lo"), code: nextLotCode({ lots }), expiryDate: null, qty: oldStock });
    p.lots = lots;
    DB.recalcStock(p);
    return newLot.code;
  }
  p.stock = DB.roundQty((p.stock || 0) + qty);
  if (expiryDate) p.expiryDate = expiryDate;
  return "";
}

/* ---------- Phiếu nhập hàng nhiều mặt hàng (v49) ---------- */
/* ---------- Tìm kiếm đa từ khóa (v54): 1 hàm dùng chung ---------- */
// Chuẩn hóa để so khớp: chữ thường, bỏ dấu (đ -> d), giữ dấu cách để tách từ.
function normSearch(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
}
// Kết quả chỉ hiện khi MỌI từ trong chuỗi tìm đều xuất hiện ở đâu đó trong
// các trường tìm được — mỗi từ có thể nằm ở trường khác nhau, thứ tự nào
// cũng được. Gõ không dấu vẫn ra vì cả 2 phía đều đã chuẩn hóa.
function matchKeywords(fields, q) {
  const words = normSearch(q).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fields.map(normSearch).join(" ");
  return words.every((w) => hay.includes(w));
}
// Tìm mặt hàng để thêm vào phiếu nhập: đa từ khóa (mọi từ đều phải khớp
// ở tên, mã hoặc nhóm hàng, thứ tự nào cũng được, gõ không dấu vẫn ra),
// bỏ hàng Combo (Combo không có tồn kho riêng), tối đa 8 kết quả.
function siSearchProducts(list, q) {
  if (!String(q || "").trim()) return [];
  const cats = {};
  DB.get().categories.forEach((c) => { cats[c.id] = c.name; });
  return list.filter((p) => !p.isBundle &&
    matchKeywords([p.name, p.code, cats[p.categoryId]], q)).slice(0, 8);
}
// Tổng tiền phiếu nhập = Σ số lượng × giá nhập từng dòng.
function siVoucherTotals(lines) {
  return lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.cost) || 0), 0);
}
// Kiểm tra 1 dòng phiếu trước khi lưu: trả về thông báo lỗi hoặc "".
function siValidateLine(p, l) {
  if (!String(l.unit || "").trim()) return `Nhập đơn vị cho ${p.name}.`;
  if (!(Number(l.qty) > 0)) return `Nhập số lượng lớn hơn 0 cho ${p.name}.`;
  if (Number(l.cost) < 0) return `Giá nhập của ${p.name} không được âm.`;
  if (l.hasHSD) {
    if (!l.lotId) return `Chọn lô cho ${p.name} (hoặc chọn Thêm lô mới).`;
    if (l.lotId === "__new__" && !l.expiry) return `Chọn hạn sử dụng cho lô mới của ${p.name}.`;
  }
  return "";
}

function openStockInVoucher(restore) {
  const db = DB.get();
  // Mở lại phiếu đang nhập dở sau khi tạo mới hàng hóa (v176-dev): giữ
  // nguyên các dòng đã nhập + ghi chú, thêm mặt hàng vừa tạo vào phiếu.
  const lines = (restore && restore.lines ? restore.lines.map((l) => ({ ...l })) : []); // {productId, unit, qty, cost, expiry}
  // Gợi ý đơn vị đã dùng trong cửa hàng cho ô đơn vị (gõ tay vẫn được).
  const unitOptions = [...new Set(db.products.map((p) => String(p.unit || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi"));
  const card = openModal(`<h3>📥 Nhập hàng — Phiếu nhập mới</h3>
    <div style="display:flex;gap:8px">
      <input id="siSearch" type="text" placeholder="Tìm theo mã, tên hàng…" autocomplete="off" style="flex:1;min-width:0">
      <button type="button" class="btn btn-outline" id="siCreateProduct" style="flex:0 0 auto;white-space:nowrap">+ Tạo mới</button>
    </div>
    <datalist id="siUnitList">${unitOptions.map((u) => `<option value="${esc(u)}">`).join("")}</datalist>
    <div id="siResults"></div>
    <div style="margin-top:12px">
      <div id="siEmpty" class="muted" style="text-align:center;padding:18px;border:1px dashed var(--line);border-radius:10px">Chưa có mặt hàng nào — tìm ở trên rồi bấm vào mặt hàng để thêm vào phiếu.</div>
      <div id="siList"></div>
    </div>
    <div id="siTotals" class="si-totals">0 mặt hàng · Tổng tiền: <b>0đ</b></div>
    <label style="margin-top:12px">Ghi chú<input id="siNote" type="text" placeholder="VD: Nhập từ nhà cung cấp…"></label>
    <div id="siCancelConfirm" style="display:none;margin-top:10px;padding:10px 12px;border:1px solid var(--red);border-radius:10px;background:#fef2f2;align-items:center;gap:8px;flex-wrap:wrap">
      <span id="siCancelConfirmText" style="flex:1;color:#991b1b">Phiếu đang có mặt hàng chưa lưu. Bỏ phiếu này?</span>
      <button type="button" class="btn btn-outline btn-sm" id="siCancelKeep">Tiếp tục nhập</button>
      <button type="button" class="btn btn-danger btn-sm" id="siCancelDrop">Bỏ phiếu</button>
    </div>
    <div class="modal-actions" style="align-items:center">
      <button type="button" class="btn btn-outline" id="siCancel">Hủy</button>
      <button type="button" class="btn btn-primary" id="siSave">Lưu phiếu nhập</button>
    </div>`, "xl");
  const searchEl = $("#siSearch", card);
  const resultsEl = $("#siResults", card);
  const listEl = $("#siList", card);
  const emptyEl = $("#siEmpty", card);
  const totalsEl = $("#siTotals", card);
  const cancelConfirmEl = $("#siCancelConfirm", card);
  function findProduct(id) { return DB.get().products.find((p) => p.id === id); }
  function renderTotals() {
    totalsEl.innerHTML = `${lines.length} mặt hàng · Tổng tiền: <b>${fmt(siVoucherTotals(lines))}đ</b>`;
    listEl.querySelectorAll(".si-row").forEach((row) => {
      const l = lines.find((x) => x.productId === row.dataset.id);
      if (!l) return;
      const amt = row.querySelector(".si-amt");
      if (amt) amt.textContent = fmt((Number(l.qty) || 0) * (Number(l.cost) || 0)) + "đ";
    });
  }
  function renderList() {
    emptyEl.style.display = lines.length ? "none" : "";
    cancelConfirmEl.style.display = "none";
    listEl.innerHTML = lines.map((l) => {
      const p = findProduct(l.productId);
      if (!p) return "";
      // Lô đã có của mặt hàng: chỉ lô có HSD mới chọn được ở đây (lô
      // không HSD thuộc về đường nhập thường khi chưa tích "Hàng có HSD").
      const hsdLots = (p.lots || []).filter((x) => x.expiryDate);
      return `<div class="si-row" data-id="${p.id}">
        <div class="si-main">
          <span class="si-name"><b>${esc(p.name)}</b> - <input type="text" class="si-unit" list="siUnitList" value="${esc(l.unit || p.unit)}"><br><span class="muted">${esc(p.code)} · Tồn hiện tại: ${DB.roundQty(p.stock || 0)}</span></span>
          <label class="si-f-qty">Số lượng<input type="number" class="si-qty" min="0" step="${compQtyStep(l.unit || p.unit).step}" value="${l.qty}"></label>
          <label class="si-f-cost">Đơn giá<input type="text" inputmode="numeric" class="si-cost" value="${fmt(l.cost)}"></label>
          <label class="si-f-amt">Thành tiền<span class="si-amt num">${fmt(l.qty * l.cost)}đ</span></label>
          <button type="button" class="link-btn si-del" style="color:var(--red)" title="Bỏ khỏi phiếu">✕</button>
        </div>
        <div class="si-lotrow ${l.hasHSD ? "" : "off"}">
          <label class="si-hsd-check"><input type="checkbox" class="si-has-hsd" ${l.hasHSD ? "checked" : ""}> Hàng có HSD</label>
          <label class="si-lot-label">Lô<select class="si-lot-sel" ${l.hasHSD ? "" : "disabled"}>
            <option value="">— Chọn lô —</option>
            ${hsdLots.map((lot) => `<option value="${lot.id}" ${lot.id === l.lotId ? "selected" : ""}>${esc(lot.code)} · HSD ${fmtHSD(lot.expiryDate)} · Còn ${fmtQty(lot.qty)} ${esc(p.unit)}</option>`).join("")}
            <option value="__new__" ${l.lotId === "__new__" ? "selected" : ""}>＋ Thêm lô mới</option>
          </select></label>
          ${l.lotId === "__new__" ? `<label>Tên lô<input type="text" class="si-lot-new" placeholder="VD: Lô 3" value="${esc(l.lot || "")}"></label>
          <label>Hạn sử dụng<input type="date" class="si-expiry" value="${l.expiry || ""}"></label>` : (l.lotId ? `<span class="muted">HSD ${fmtHSD(l.expiry)}</span>` : "")}
        </div>
      </div>`;
    }).join("");
    renderTotals();
  }
  function addLine(p) {
    const existing = lines.find((l) => l.productId === p.id);
    if (existing) {
      notify(`${p.name} đã có trong phiếu rồi.`);
      const row = listEl.querySelector(`.si-row[data-id="${p.id}"] .si-qty`);
      if (row) row.focus();
      return;
    }
    // Mặt hàng mới chọn lên ĐẦU danh sách để nhập số lượng ngay,
    // khỏi phải lướt xuống dưới tìm.
    lines.unshift({ productId: p.id, unit: p.unit || "", qty: 1, cost: p.costPrice || 0, expiry: "", lot: "", lotId: "", hasHSD: false });
    renderList();
    searchEl.value = "";
    resultsEl.innerHTML = "";
    searchEl.focus();
  }
  // Nút + Tạo mới (v176-dev): quét mã không có mặt hàng thì tạo mới ngay
  // trong phiếu. Chỉ điền sẵn mã khi ô tìm kiếm có chữ mà không khớp mặt
  // hàng nào (đúng trường hợp "quét mã không có"); gõ tên để tìm thì để
  // trống mã cho admin tự nhập. Phiếu đang nhập dở được giữ lại: lưu hay
  // hủy form tạo mới đều quay lại phiếu cũ, mặt hàng vừa tạo (nếu có)
  // tự thêm vào phiếu.
  $("#siCreateProduct", card).onclick = () => {
    const q = searchEl.value.trim();
    const code = q && siSearchProducts(DB.get().products, q).length === 0 ? q : "";
    const draftLines = lines.map((l) => ({ ...l }));
    const draftNote = $("#siNote", card).value;
    const backToVoucher = (item) => openStockInVoucher({
      lines: draftLines,
      note: draftNote,
      addProductId: item && !item.isBundle ? item.id : null,
    });
    openProductForm(null, { code, onSaved: backToVoucher, onCancel: () => backToVoucher(null) });
  };
  searchEl.addEventListener("input", () => {
    const hits = siSearchProducts(DB.get().products, searchEl.value);
    resultsEl.innerHTML = hits.map((p) => `<button type="button" class="si-result" data-id="${p.id}">
      <span><b>${esc(p.name)}</b> <span class="muted">${esc(p.code)} · ${esc(p.unit)}</span></span>
      <span class="muted">Tồn ${DB.roundQty(p.stock || 0)} · Giá vốn ${fmt(p.costPrice || 0)}đ</span>
    </button>`).join("");
  });
  resultsEl.addEventListener("click", (e) => {
    const b = e.target.closest(".si-result");
    if (!b) return;
    const p = findProduct(b.dataset.id);
    if (p) addLine(p);
  });
  listEl.addEventListener("input", (e) => {
    const row = e.target.closest(".si-row");
    if (!row) return;
    const l = lines.find((x) => x.productId === row.dataset.id);
    if (!l) return;
    if (e.target.classList.contains("si-qty")) l.qty = parseFloat(e.target.value) || 0;
    if (e.target.classList.contains("si-unit")) {
      l.unit = e.target.value;
      // Đổi đơn vị thì bước nhảy số lượng đổi theo (Kg -> 0,1; Hộp -> 1).
      const qtyInput = row.querySelector(".si-qty");
      if (qtyInput) qtyInput.step = compQtyStep(l.unit).step;
    }
    if (e.target.classList.contains("si-cost")) {
      fmtMoneyField(e.target);
      l.cost = readMoneyField(e.target);
    }
    if (e.target.classList.contains("si-lot-new")) l.lot = e.target.value;
    if (e.target.classList.contains("si-expiry")) l.expiry = e.target.value || "";
    renderTotals();
  });
  // Chọn lô và tích/bỏ "Hàng có HSD": vẽ lại danh sách theo trạng thái mới.
  listEl.addEventListener("change", (e) => {
    const row = e.target.closest(".si-row");
    if (!row) return;
    const l = lines.find((x) => x.productId === row.dataset.id);
    if (!l) return;
    // Chọn lô: lô đã có thì lấy luôn HSD gắn với lô đó; "Thêm lô mới"
    // thì mở ô đặt tên lô + chọn HSD cho lô mới đó.
    if (e.target.classList.contains("si-lot-sel")) {
      const p = findProduct(l.productId);
      const v = e.target.value;
      if (v === "__new__") { l.lotId = "__new__"; l.lot = ""; l.expiry = ""; }
      else if (v) {
        const lot = ((p && p.lots) || []).find((x) => x.id === v);
        l.lotId = v; l.lot = lot ? lot.code : ""; l.expiry = lot ? (lot.expiryDate || "") : "";
      } else { l.lotId = ""; l.lot = ""; l.expiry = ""; }
      renderList();
      // Vừa chọn Thêm lô mới: đưa con trỏ vào ô Tên lô để gõ ngay.
      if (v === "__new__") {
        const inp = listEl.querySelector(`.si-row[data-id="${l.productId}"] .si-lot-new`);
        if (inp) inp.focus();
      }
      return;
    }
    // Tích "Hàng có HSD" thì dòng lô sáng lên để chọn lô; bỏ tích thì
    // dòng mờ lại và lô/HSD đã chọn bị xóa (không ghi vào kho).
    if (!e.target.classList.contains("si-has-hsd")) return;
    l.hasHSD = e.target.checked;
    if (!l.hasHSD) { l.lotId = ""; l.lot = ""; l.expiry = ""; }
    renderList();
  });
  listEl.addEventListener("click", (e) => {
    const del = e.target.closest(".si-del");
    if (!del) return;
    const row = del.closest(".si-row");
    const i = lines.findIndex((x) => x.productId === row.dataset.id);
    if (i >= 0) lines.splice(i, 1);
    renderList();
  });
  // Nút Hủy: phiếu đã có dòng hàng thì hỏi xác nhận trong phiếu (không
  // dùng cửa sổ xác nhận riêng vì nó sẽ thay thế phiếu đang mở).
  $("#siCancel", card).onclick = () => {
    if (!lines.length) { closeModal(); return; }
    $("#siCancelConfirmText", card).textContent = `Phiếu đang có ${lines.length} mặt hàng chưa lưu. Bỏ phiếu này?`;
    cancelConfirmEl.style.display = "flex";
  };
  $("#siCancelKeep", card).onclick = () => { cancelConfirmEl.style.display = "none"; };
  $("#siCancelDrop", card).onclick = () => closeModal();
  let siVoucherCode = null;
  $("#siSave", card).onclick = async () => {
    if (!Auth.can("products")) { notify("Tài khoản này không có quyền nhập hàng."); return; }
    if (!lines.length) { notify("Chưa có mặt hàng nào trong phiếu."); return; }
    // Chỉ xử lý các dòng chưa lưu thành công (nếu lần trước mất mạng giữa chừng,
    // dòng đã đánh dấu _saved sẽ được bỏ qua để không cộng đôi tồn kho).
    const pending = lines.filter((l) => !l._saved);
    if (!pending.length) { closeModal(); renderProducts(); return; }
    for (const l of pending) {
      const p = findProduct(l.productId);
      if (!p) continue;
      const err = siValidateLine(p, l);
      if (err) { notify(err); return; }
    }
    const total = siVoucherTotals(lines);
    if (!siVoucherCode) siVoucherCode = "PN" + Date.now().toString().slice(-6);
    const code = siVoucherCode;
    const note = $("#siNote", card).value.trim();
    const changedUnits = [];
    // Phiếu nhiều mặt hàng thì mỗi dòng là 2 lần ghi Firestore nên có thể
    // mất vài giây: khóa nút Lưu/Hủy, hiện "Đang lưu…" kèm tiến trình để
    // admin biết app vẫn đang lưu (và không bấm Lưu 2 lần).
    const saveBtn = $("#siSave", card);
    const cancelBtn = $("#siCancel", card);
    saveBtn.disabled = true; cancelBtn.disabled = true;
    const setProgress = (i) => {
      saveBtn.textContent = pending.length > 1 ? `Đang lưu… ${i}/${pending.length}` : "Đang lưu…";
      totalsEl.textContent = `Đang lưu… ${i}/${pending.length} mặt hàng`;
    };
    setProgress(0);
    try {
      let done = 0;
      for (const l of pending) {
        const p = findProduct(l.productId);
        if (!p) { l._saved = true; done++; setProgress(done); continue; }
        // Clone sâu sản phẩm trước khi chỉnh sửa và ghi Firestore để không làm lệch
        // dữ liệu bộ nhớ cục bộ nếu DB.put gặp lỗi mạng.
        const nextP = { ...p, lots: Array.isArray(p.lots) ? p.lots.map((lot) => ({ ...lot })) : p.lots };
        // Sửa đơn vị ngay lúc nhập: đơn vị mới ghi đè lên mặt hàng.
        const newUnit = String(l.unit || "").trim();
        if (newUnit && newUnit !== nextP.unit) {
          changedUnits.push(`${nextP.name} (${nextP.unit} → ${newUnit})`);
          nextP.unit = newUnit;
        }
        // Chỉ ghi lô/HSD khi đã tích "Hàng có HSD"; không tích thì nhập
        // thường (cộng vào lô không HSD hoặc tồn thẳng như trước).
        const lotCode = siApplyStockIn(nextP, l.qty, l.hasHSD ? (l.expiry || null) : null, l.hasHSD ? (l.lot || "").trim() : "");
        await DB.put("products", nextP);
        await DB.put("stockIns", { id: DB.uid("si"), voucherCode: code, productId: nextP.id, name: nextP.name, unit: newUnit, qty: l.qty, cost: l.cost, lotCode: lotCode || "", expiryDate: l.hasHSD ? (l.expiry || null) : null, date: todayStr(), time: new Date().toISOString(), note });
        l._saved = true;
        done++;
        setProgress(done);
      }
      // Nhập hàng KHÔNG ghi phiếu chi vào Sổ quỹ (hàng mua từ kênh khác) —
      // phiếu chỉ ghi nhận số lượng, giá nhập và hạn sử dụng để bán hàng.
      DB.logActivity(`Nhập kho theo phiếu ${code}: ${lines.length} mặt hàng`, total, "📥");
      closeModal(); renderProducts();
      notify(`Đã lưu phiếu nhập ${code} - ${fmt(total)}đ${changedUnits.length ? `. Đổi đơn vị: ${changedUnits.slice(0, 3).join("; ")}${changedUnits.length > 3 ? ` và ${changedUnits.length - 3} mặt hàng khác` : ""}` : ""}`);
    } catch (err) {
      // Lưu dở (mất mạng...): mở nút lại để admin thử lại, các dòng đã lưu
      // xong đã được đánh dấu _saved nên bấm Lưu lại sẽ chỉ lưu phần còn thiếu.
      saveBtn.disabled = false; cancelBtn.disabled = false;
      saveBtn.textContent = "Lưu phiếu nhập";
      renderTotals();
      notify("Lưu phiếu chưa xong, kiểm tra mạng rồi bấm Lưu lại.");
    }
  };
  // Mở lại phiếu đang nhập dở (v176-dev): vẽ lại các dòng đã có, giữ ghi
  // chú, thêm mặt hàng vừa tạo lên đầu phiếu.
  if (restore) {
    if (restore.note) $("#siNote", card).value = restore.note;
    renderList();
    if (restore.addProductId) {
      const np = findProduct(restore.addProductId);
      if (np) addLine(np);
    }
  }
  searchEl.focus();
}
$("#stockInVoucherBtn").addEventListener("click", () => openStockInVoucher());

/* ---------- Import / Xuất file hàng hóa ---------- */
function downloadBlob(blob, filename) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function xlsxAvailable() { return typeof XLSX !== "undefined"; }

// Chuẩn hóa tên cột để đối chiếu: bỏ dấu, viết thường, bỏ ký tự lạ.
function normHeader(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}
function findCol(headers, candidates) {
  const normed = headers.map(normHeader);
  for (const c of candidates) {
    const i = normed.indexOf(normHeader(c));
    if (i >= 0) return i;
  }
  // Tiêu đề có thêm chú thích trong ngoặc, VD "Hạn sử dụng (yyyy-mm-dd)".
  for (const c of candidates) {
    const nc = normHeader(c);
    if (nc.length < 4) continue;
    const i = normed.findIndex((h) => h.startsWith(nc));
    if (i >= 0) return i;
  }
  return -1;
}
// Đọc CSV kể cả ô chứa dấu phẩy trong dấu ngoặc kép.
function parseCsvText(text) {
  const rows = [];
  let row = [], cur = "", inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
      else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ",") { row.push(cur); cur = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cur); cur = ""; if (row.length > 1 || row[0] !== "") rows.push(row); row = [];
    } else cur += ch;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
// Tải file mẫu nhập hàng hóa (file Sếp gửi 27/11, lưu dạng base64 trong
// js/template.js vì file .xlsx không đẩy trực tiếp lên GitHub được).
function downloadTemplateExcel() {
  try {
    const bin = atob(TEMPLATE_XLSX_B64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    downloadBlob(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "file-mau-hang-hoa.xlsx");
  } catch (err) {
    notify("Không tải được file mẫu. Kiểm tra mạng rồi thử lại.");
  }
}
// Tải file hàng hóa: xuất TẤT CẢ mặt hàng hiện tại theo đúng khung 9 cột của
// file mẫu (để sao lưu) — khác với "File excel mẫu" trong cửa sổ Import vốn
// tải file mẫu trống. Có sẵn XLSX thì xuất .xlsx, không thì xuất .csv.
function productExportRows() {
  const db = DB.get();
  const catName = (id) => (db.categories.find((c) => c.id === id) || {}).name || "";
  const rows = [["Mã hàng", "Tên hàng hóa", "Đơn vị tính", "Nhóm hàng", "Link ảnh sản phẩm", "Giá vốn", "Giá bán", "Tồn kho", "Hạn sử dụng"]];
  for (const p of db.products) rows.push([p.code, p.name, p.unit, catName(p.categoryId), p.image || "", p.costPrice || 0, p.price, p.stock || 0, p.expiryDate || ""]);
  return rows;
}
function downloadProductsExcel() {
  const rows = productExportRows();
  const fname = "hang-hoa-" + todayStr() + ".xlsx";
  if (xlsxAvailable()) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "HangHoa");
    XLSX.writeFile(wb, fname);
  } else {
    const csv = rows.map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    downloadBlob(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }), fname.replace(/\.xlsx$/, ".csv"));
  }
}
$("#templateProductsBtn").addEventListener("click", downloadProductsExcel);

// Cửa sổ Import file: chọn file, tải file excel mẫu, xem kết quả.
function openImportModal() {
  openModal(`<h3>Nhập hàng hóa từ Excel</h3>
    <p class="muted">Cột có dấu * là bắt buộc. Trùng Mã hàng sẽ cập nhật thay vì tạo mới.</p>
    <input type="file" id="impFile" accept=".xlsx,.xls,.csv" style="display:none">
    <div class="modal-actions" style="justify-content:flex-start">
      <button id="impPickBtn" class="btn btn-primary" type="button">📂 Chọn file để nhập</button>
      <button id="impExportBtn" class="btn btn-outline" type="button">⬇ File excel mẫu</button>
      <button class="btn btn-ghost" type="button" onclick="closeModal()">Đóng</button>
    </div>
    <div id="impResult" class="muted" style="margin-top:12px"></div>`);
  $("#impPickBtn").addEventListener("click", () => $("#impFile").click());
  $("#impExportBtn").addEventListener("click", downloadTemplateExcel);
  $("#impFile").addEventListener("change", handleProductImport);
}
$("#importProductsBtn").addEventListener("click", openImportModal);

async function handleProductImport(e) {
  if (!Auth.can("products")) { notify("Tài khoản này không có quyền nhập hàng hóa."); return; }
  const f = e.target.files[0]; if (!f) return;
  const res = $("#impResult");
  const pickBtn = $("#impPickBtn");
  if (pickBtn) pickBtn.disabled = true;
  const done = () => { if (pickBtn) pickBtn.disabled = false; };
  const fail = (msg) => { if (res) res.innerHTML = `<span style="color:var(--red)">File lỗi: ${esc(msg)}</span>`; e.target.value = ""; done(); };
  // Báo ngay là đã nhận file và đang nhập, để người dùng biết app đang làm việc.
  if (res) res.innerHTML = "⏳ Đang nhập…";
  let rows = [];
  try {
    if (/\.xlsx?$/i.test(f.name)) {
      if (!xlsxAvailable()) { fail("không tải được thư viện đọc file Excel. Kiểm tra mạng rồi thử lại."); return; }
      const buf = await f.arrayBuffer();
      const wb = XLSX.read(buf);
      rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    } else if (/\.csv$/i.test(f.name)) {
      rows = parseCsvText(await f.text());
    } else {
      fail("định dạng file không hỗ trợ. Chỉ nhận file .xlsx hoặc .csv theo mẫu."); return;
    }
  } catch (err) { fail("không đọc được file. Hãy dùng file Excel theo mẫu của KOMATI Pos."); return; }
  if (!rows.length) { fail("file trống, không có dữ liệu."); return; }
  const headers = rows[0].map((h) => String(h ?? ""));
  // Đọc theo TÊN cột nên file có thứ tự cột nào cũng nhập đúng.
  const col = {
    code: findCol(headers, ["Mã hàng", "Mã"]),
    name: findCol(headers, ["Tên hàng hóa", "Tên hàng", "Tên"]),
    unit: findCol(headers, ["Đơn vị tính", "Đơn vị"]),
    cat: findCol(headers, ["Nhóm hàng", "Nhóm"]),
    image: findCol(headers, ["Link ảnh sản phẩm", "Link ảnh", "Ảnh", "Hình ảnh"]),
    price: findCol(headers, ["Giá bán"]),
    cost: findCol(headers, ["Giá vốn"]),
    stock: findCol(headers, ["Tồn kho", "Tồn"]),
    expiry: findCol(headers, ["Hạn sử dụng"]),
  };
  if (col.name < 0) { fail("không tìm thấy cột Tên hàng hóa trong file. Kiểm tra lại tiêu đề cột."); return; }
  const db = DB.get();
  let added = 0, updated = 0, skipped = 0;
  const skipReasons = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]; if (!r) continue;
    const val = (idx) => idx >= 0 ? String(r[idx] ?? "").trim() : "";
    // Các cột có dấu * trong file mẫu là bắt buộc: Mã hàng, Tên hàng hóa,
    // Đơn vị tính, Nhóm hàng, Giá bán. Dòng thiếu 1 trong các cột này thì
    // bỏ qua và ghi rõ lý do. Link ảnh/Giá vốn/Tồn kho/Hạn sử dụng để
    // trống thì app tự để trống / 0 / 0 / không có hạn sử dụng.
    const missing = [];
    const code = val(col.code); if (!code) missing.push("Mã hàng");
    const name = val(col.name); if (!name) missing.push("Tên hàng hóa");
    const unit = val(col.unit); if (!unit) missing.push("Đơn vị tính");
    const catName = val(col.cat); if (!catName) missing.push("Nhóm hàng");
    const priceRaw = col.price >= 0 ? r[col.price] : "";
    if (String(priceRaw ?? "").trim() === "") missing.push("Giá bán");
    if (missing.length) { skipped++; skipReasons.push(`Dòng ${i + 1}: thiếu ${missing.join(", ")}`); continue; }
    let cat = db.categories.find((c) => c.name.toLowerCase() === catName.toLowerCase());
    if (!cat) { cat = { id: DB.uid("cat"), name: catName }; await DB.put("categories", cat); }
    const price = Math.max(0, parseMoneyCell(priceRaw));
    const cost = Math.max(0, parseMoneyCell(col.cost >= 0 ? r[col.cost] : 0));
    const stock = Math.max(0, moneyInput(col.stock >= 0 ? r[col.stock] : 0));
    const expiry = parseExpiry(col.expiry >= 0 ? r[col.expiry] : "");
    const image = safeImgUrl(val(col.image));
    const existing = db.products.find((p) => p.code.toLowerCase() === code.toLowerCase());
    if (existing) {
      existing.name = name; existing.unit = unit; existing.categoryId = cat.id;
      existing.price = price; existing.costPrice = cost;
      if (image) existing.image = image;
      // Chỉ cập nhật tồn kho và HSD khi mặt hàng chưa quản lý theo lô (lô quản lý tồn và HSD riêng).
      if (!(existing.lots && existing.lots.length)) {
        existing.stock = stock;
        existing.expiryDate = expiry;
      }
      await DB.put("products", existing);
      updated++;
    } else {
      await DB.put("products", {
        id: DB.uid("sp"), code, name, categoryId: cat.id,
        costPrice: cost, price, unit, units: [], stock,
        expiryDate: expiry, image, createdAt: new Date().toISOString(),
      });
      added++;
    }
  }
  e.target.value = "";
  if (res) res.innerHTML = `Đã nhập xong: <b>${added} mặt hàng mới</b>, <b>${updated} mặt hàng cập nhật</b>${skipped ? `, ${skipped} dòng bỏ qua` : ""}.${skipped ? `<br><span style="color:var(--red)">${skipReasons.slice(0, 10).map(esc).join("<br>")}${skipReasons.length > 10 ? `<br>…và ${skipReasons.length - 10} dòng khác` : ""}</span>` : ""}`;
  renderProducts();
  done();
}

// Tiền trong file có thể ghi "65.000đ", "65.000", "65,000" hay "65000" —
// đều là 65.000 đồng. Dấu . và , ở đây là phân cách hàng nghìn (kiểu Việt
// Nam); chỉ coi dấu cuối là thập phân khi phần sau nó có 1-2 chữ số.
function parseMoneyCell(v) {
  let s = String(v ?? "").replace(/[^\d.,-]/g, "").trim();
  if (!s) return 0;
  const neg = s.startsWith("-");
  s = s.replace(/-/g, "");
  if (!s) return 0;
  const parts = s.split(/[.,]/);
  let num;
  if (parts.length === 1) {
    num = parseFloat(parts[0]);
  } else {
    const last = parts[parts.length - 1];
    const rest = parts.slice(0, -1);
    const allGroups3 = rest.every((g) => g.length === 3) && last.length === 3;
    if (allGroups3 || last.length === 3) num = parseFloat(parts.join(""));
    else if (last.length <= 2) num = parseFloat(rest.join("") + "." + last);
    else num = parseFloat(parts.join(""));
  }
  if (isNaN(num)) return 0;
  return Math.max(0, Math.round(neg ? -num : num));
}

// Hạn sử dụng trong file Excel có thể là số seri ngày của Excel (VD 45992),
// hoặc chuỗi dd/mm/yyyy, hoặc yyyy-mm-dd — đều đổi về yyyy-mm-dd; để trống
// thì trả null (không có hạn sử dụng).
function parseExpiry(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = parseFloat(s);
    if (n > 20000 && n < 80000) {
      const d = new Date(Math.round((n - 25569) * 86400 * 1000));
      if (!isNaN(d)) return d.toISOString().slice(0, 10);
    }
  }
  const m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return null;
}

/* ---------- Quản lý Nhóm hàng ---------- */
function openCategoryModal() {
  if (!Auth.can("products")) { notify("Tài khoản này không có quyền quản lý nhóm hàng."); return; }
  const db = DB.get();
  const count = (id) => db.products.filter((p) => p.categoryId === id).length;
  openModal(`<h3>🗂 Nhóm hàng</h3>
    <p class="muted">Thêm, đổi tên hoặc xóa nhóm hàng. Nhóm đang có hàng hóa thì không xóa được. Nút ↑ ↓ đổi vị trí nhóm trong danh sách thả xuống ở tab Hàng hóa (chỉ hiện trên máy tính).</p>
    <div class="toolbar" style="margin-top:10px">
      <input id="catNewName" type="text" placeholder="Tên nhóm hàng mới…" autocomplete="off" style="flex:1">
      <button id="catAddBtn" class="btn btn-primary" type="button">+ Thêm nhóm</button>
    </div>
    <div id="catList">${db.categories.map((c, i) => `<div class="rank-row"><span>${esc(c.name)} <span class="muted">(${count(c.id)} mặt hàng)</span></span><span style="white-space:nowrap">
      <span class="cat-move"><button class="link-btn" data-act="up" data-id="${c.id}" type="button" title="Lên trên" ${i === 0 ? "disabled" : ""}>↑</button><button class="link-btn" data-act="down" data-id="${c.id}" type="button" title="Xuống dưới" ${i === db.categories.length - 1 ? "disabled" : ""}>↓</button></span>
      <button class="link-btn" data-act="rename" data-id="${c.id}" type="button">Đổi tên</button>
      <button class="link-btn" data-act="del" data-id="${c.id}" type="button" style="color:var(--red)">Xóa</button></span></div>`).join("") || `<p class="muted">Chưa có nhóm hàng nào.</p>`}</div>
    <div class="modal-actions"><button class="btn btn-ghost" type="button" onclick="closeModal()">Đóng</button></div>`);
  $("#catAddBtn").addEventListener("click", async () => {
    const name = $("#catNewName").value.trim();
    if (!name) { notify("Nhập tên nhóm hàng."); return; }
    if (db.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) { notify(`Nhóm "${name}" đã có rồi.`); return; }
    await DB.put("categories", { id: DB.uid("cat"), name, catOrder: Math.max(-1, ...db.categories.map((x) => typeof x.catOrder === "number" ? x.catOrder : -1)) + 1 });
    closeModal(); openCategoryModal(); renderProducts();
  });
  $("#catList").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]"); if (!btn) return;
    const c = db.categories.find((x) => x.id === btn.dataset.id); if (!c) return;
    if (btn.dataset.act === "up" || btn.dataset.act === "down") {
      const idx = db.categories.findIndex((x) => x.id === c.id);
      const j = btn.dataset.act === "up" ? idx - 1 : idx + 1;
      if (idx < 0 || j < 0 || j >= db.categories.length) return;
      const arr = db.categories;
      [arr[idx], arr[j]] = [arr[j], arr[idx]];
      for (let k = 0; k < arr.length; k++) { arr[k].catOrder = k; await DB.put("categories", arr[k]); }
      closeModal(); openCategoryModal(); renderProducts();
      return;
    }
    if (btn.dataset.act === "rename") {
      const name = prompt("Tên nhóm hàng mới:", c.name);
      if (name === null) return;
      const nn = name.trim();
      if (!nn) { notify("Tên nhóm không được để trống."); return; }
      if (db.categories.some((x) => x.id !== c.id && x.name.toLowerCase() === nn.toLowerCase())) { notify(`Nhóm "${nn}" đã có rồi.`); return; }
      c.name = nn; await DB.put("categories", c);
      closeModal(); openCategoryModal(); renderProducts();
    }
    if (btn.dataset.act === "del") {
      const n = count(c.id);
      if (n > 0) { notify(`Nhóm "${c.name}" đang có ${n} mặt hàng, không xóa được. Chuyển các mặt hàng sang nhóm khác trước.`); return; }
      if (await confirmBox("Xóa nhóm hàng", `Xóa nhóm "${c.name}"?`)) {
        await DB.remove("categories", c.id);
        closeModal(); openCategoryModal(); renderProducts();
      }
    }
  });
}
$("#categoryManageBtn").addEventListener("click", openCategoryModal);

/* ---------- ĐƠN HÀNG ---------- */
let orderSel = new Set();
function renderOrders() {
  const db = DB.get();
  const kind = $("#orderPeriodSelect").value;
  const custom = $("#orderPeriodDate").value;
  const { from, to } = periodRange(kind, custom);
  const list = db.orders.filter((o) => inRange(o.date, from, to)).sort((a, b) => b.time.localeCompare(a.time));
  const staff = isStaffUser();
  $("#checkAllOrders").style.display = staff ? "none" : "";
  // Hết đơn trong kỳ: ẩn bảng, hiện dòng báo trống căn giữa màn hình (dòng
  // cũ nằm trong bảng rộng 640px nên trên điện thoại bị lệch sang một bên).
  const ordersEmpty = !list.length;
  $("#ordersTbl").hidden = ordersEmpty;
  $("#ordersEmpty").hidden = !ordersEmpty;
  $("#orderTable").innerHTML = list.map((o) => {
    const s = orderStats(o);
    const badge = o.status === "completed" ? `<span class="badge badge-green">Hoàn thành</span>`
      : o.status === "returned" ? `<span class="badge badge-amber">Đã trả hàng</span>` : `<span class="badge badge-red">Đã hủy</span>`;
    return `<tr>
      <td class="cb">${staff ? "" : `<input type="checkbox" class="row-check" data-id="${o.id}" ${orderSel.has(o.id) ? "checked" : ""}>`}</td>
      <td><b>${esc(o.code)}</b></td>
      <td>${dLabel(o.date)} ${new Date(o.time).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}</td>
      <td>${esc(o.customerName || "Khách lẻ")}</td>
      <td class="num">${fmt(s.revenue)}đ</td>
      <td>${payLabelOrder(o)}</td>
      <td>${badge}</td>
      <td style="white-space:nowrap"><button class="link-btn" data-act="view" data-id="${o.id}" type="button">Xem</button>
      ${o.status === "completed" && !staff ? `<button class="link-btn" data-act="edit" data-id="${o.id}" type="button">Sửa</button>` : ""}</td></tr>`;
  }).join("");
  updateBulkBar("orders", orderSel, "hóa đơn");
}
// Hiện/ẩn nút "Tải lịch sử cũ hơn 60 ngày" ở tab Đơn hàng và Sổ quỹ.
function syncOldHistoryButtons() {
  const show = DB.isFirebase() && !DB.isFullHistoryLoaded();
  const b1 = $("#loadOldOrdersBtn"); if (b1) b1.hidden = !show;
  const b2 = $("#loadOldCashBtn"); if (b2) b2.hidden = !show;
}
let loadingFullHistory = false;
async function ensureFullHistory(btn, silent) {
  if (!DB.isFirebase() || DB.isFullHistoryLoaded() || loadingFullHistory) return;
  loadingFullHistory = true;
  const orig = btn ? btn.innerHTML : "";
  if (btn) { btn.disabled = true; btn.textContent = "⏳ Đang tải lịch sử cũ…"; }
  try {
    await DB.loadFullHistory();
    syncOldHistoryButtons();
    if (currentView === "orders") renderOrders();
    else if (currentView === "cashbook") renderCashbook();
    else if (currentView === "dashboard") renderDashboard();
    if (!silent) notify("Đã tải đầy đủ lịch sử cũ hơn 60 ngày.");
  } catch (e) {
    notify("Không tải được lịch sử cũ. Kiểm tra mạng rồi thử lại.");
  } finally {
    loadingFullHistory = false;
    if (btn) { btn.disabled = false; btn.innerHTML = orig; }
  }
}
const _loBtn = $("#loadOldOrdersBtn");
if (_loBtn) _loBtn.addEventListener("click", (e) => ensureFullHistory(e.currentTarget, false));
const _lcBtn = $("#loadOldCashBtn");
if (_lcBtn) _lcBtn.addEventListener("click", (e) => ensureFullHistory(e.currentTarget, false));

// Tải lại đơn hàng từ Firestore (chỉ tải riêng collection orders thay vì toàn DB).
async function refreshOrders() {
  const btn = $("#refreshOrdersBtn");
  const orig = btn ? btn.innerHTML : "";
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="btn-spin">⏳</span>'; }
  try {
    await DB.reloadCollections(["orders"]);
    renderOrders();
    notify("Đã cập nhật danh sách đơn hàng.");
  } catch (e) {
    notify("Không tải được dữ liệu mới. Kiểm tra mạng rồi thử lại.");
  }
  if (btn) { btn.disabled = false; btn.innerHTML = orig; }
}
$("#refreshOrdersBtn").addEventListener("click", refreshOrders);
// Tải lại khách hàng từ Firestore (chỉ tải riêng collection customers thay vì toàn DB).
async function refreshCustomers() {
  const btn = $("#refreshCustomersBtn");
  const orig = btn ? btn.innerHTML : "";
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="btn-spin">⏳</span>'; }
  try {
    await DB.reloadCollections(["customers"]);
    renderCustomers();
    notify("Đã cập nhật danh sách khách hàng.");
  } catch (e) {
    notify("Không tải được dữ liệu mới. Kiểm tra mạng rồi thử lại.");
  }
  if (btn) { btn.disabled = false; btn.innerHTML = orig; }
}
$("#refreshCustomersBtn").addEventListener("click", refreshCustomers);
// Kéo xuống để làm mới ở tab Đơn hàng (điện thoại): đang ở đầu trang, kéo
// xuống quá 70px rồi thả ra thì tải lại danh sách như nút Làm mới.
let ptrStartY = null, ptrPull = 0;
function ptrShow(text) { const el = $("#ptrIndicator"); if (el) { el.hidden = false; el.textContent = text; } }
function ptrHide() { const el = $("#ptrIndicator"); if (el) el.hidden = true; }
window.addEventListener("touchstart", (e) => {
  if (currentView !== "orders" || window.scrollY > 0 || !e.touches.length) { ptrStartY = null; return; }
  ptrStartY = e.touches[0].clientY; ptrPull = 0;
}, { passive: true });
window.addEventListener("touchmove", (e) => {
  if (ptrStartY === null || window.scrollY > 0) return;
  ptrPull = e.touches[0].clientY - ptrStartY;
  if (ptrPull > 0) {
    ptrShow(ptrPull > 70 ? "Thả ra để làm mới" : "↓ Kéo xuống để làm mới");
    if (ptrPull > 10) e.preventDefault();
  } else ptrHide();
}, { passive: false });
window.addEventListener("touchend", async () => {
  if (ptrStartY === null) return;
  const pulled = ptrPull; ptrStartY = null; ptrPull = 0;
  if (pulled > 70) { ptrShow("⏳ Đang tải…"); await refreshOrders(); }
  ptrHide();
});
$("#orderPeriodSelect").addEventListener("change", (e) => {
  $("#orderPeriodDate").hidden = e.target.value !== "custom";
  if (e.target.value !== "custom") renderOrders();
});
$("#orderPeriodDate").addEventListener("change", async () => {
  const val = $("#orderPeriodDate").value;
  if (val && DB.isFirebase() && !DB.isFullHistoryLoaded() && val < DB.historyCutoffDate()) {
    await ensureFullHistory($("#loadOldOrdersBtn"), true);
  }
  renderOrders();
});
$("#orderTable").addEventListener("click", async (e) => {
  const cb = e.target.closest(".row-check");
  if (cb) { cb.checked ? orderSel.add(cb.dataset.id) : orderSel.delete(cb.dataset.id); updateBulkBar("orders", orderSel, "hóa đơn"); return; }
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const o = DB.get().orders.find((x) => x.id === btn.dataset.id);
  if (!o) return;
  if (btn.dataset.act === "view") openOrderView(o);
  if (btn.dataset.act === "edit") openOrderEdit(o);
});
$("#checkAllOrders").addEventListener("change", (e) => {
  const kind = $("#orderPeriodSelect").value;
  const { from, to } = periodRange(kind, $("#orderPeriodDate").value);
  orderSel = new Set(e.target.checked ? DB.get().orders.filter((o) => inRange(o.date, from, to)).map((o) => o.id) : []);
  renderOrders();
});
$("#bulkDeleteOrders").addEventListener("click", async () => {
  if (!isAdminUser()) { notify("Chỉ quản trị viên mới được xóa hóa đơn."); return; }
  if (!orderSel.size) return;
  if (await confirmBox("Xóa hóa đơn", `Xóa ${orderSel.size} hóa đơn đã chọn? Hàng của hóa đơn đã hoàn thành sẽ được trả lại kho, tiền đã thu sẽ được hoàn lại.`)) {
    for (const id of [...orderSel]) {
      const o = DB.get().orders.find((x) => x.id === id);
      if (o && o.status === "completed") await reverseOrderEffects(o);
      // Xóa sạch các phiếu sổ quỹ tự sinh gắn theo hóa đơn này để không để lại phiếu mồ côi.
      const linkedEntries = (DB.get().cashEntries || []).filter((x) =>
        x.orderId === id && (x.category === "Bán hàng" || x.category === "Bán hàng ghi nợ" || x.category === "Chi hộ phí ship")
      );
      for (const ce of linkedEntries) await DB.remove("cashEntries", ce.id);
      await DB.remove("orders", id);
      if (o) DB.logActivity(`Xóa hóa đơn ${o.code}`, orderStats(o).revenue, "🗑️");
    }
    orderSel.clear(); renderOrders();
  }
});

/* ---------- ĐƠN ONLINE (khách đặt trên trang bán hàng) ---------- */
// Đơn online nằm ở collection riêng "onlineOrders" (không qua DB.get() —
// app chỉ tải COLS cố định). Quy trình: khách đặt (chờ xác nhận) → Sếp cân
// lại số lượng thực tế + nhập phí ship → copy tin nhắn chốt đơn gửi Zalo
// khách (không có Zalo thì gọi điện) → khách đồng ý thì bấm "Chuyển qua POS
// & In đơn" để nạp đơn vào POS → bấm LƯU & IN ở POS mới trừ kho (FEFO) và
// in hóa đơn, lúc đó đơn online tự chuyển "đã xác nhận" → giao xong thì bấm
// "Đã giao xong" → "hoàn thành".
let onlineOrdersCache = [];
let onlineFilter = "all"; // luôn "all" từ v123: 4 chip lọc theo trạng thái đã bỏ,
// danh sách chỉ còn lọc theo ngày (onlineDateFilter). Giữ biến cho tương thích.
let onlineDateFilter = "today"; // today | yesterday | week | month | custom (chung 5 lua chon voi tab Tong quan / Don hang, mac dinh Hom nay)
let onlineSelected = new Set(); // id các đơn online đã tích chọn (để xóa hàng loạt)
async function fetchOnlineOrders() {
  if (!DB.isFirebase()) return [];
  const snap = await firebase.firestore().collection("onlineOrders").orderBy("createdAt", "desc").limit(50).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}
function onlineStatusBadge(s) {
  return s === "chờ xác nhận" ? `<span class="badge badge-amber">Chờ gọi chốt đơn</span>`
    : s === "đã xác nhận" ? `<span class="badge badge-green">Đã chốt · Đang giao</span>`
    : s === "hoàn thành" ? `<span class="badge badge-green">Hoàn thành</span>`
    : s === "đã hủy" ? `<span class="badge badge-red">Đã hủy</span>`
    : `<span class="badge">${esc(s || "")}</span>`;
}
function onlineOrderDate(o) {
  return o.createdAt && o.createdAt.toDate ? o.createdAt.toDate() : null;
}
function onlineIsToday(o) {
  const d = onlineOrderDate(o);
  if (!d) return false;
  const n = new Date();
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
}
// Đơn có nằm trong khoảng ngày đã chọn ở ô thời gian đầu tab không.
// Dùng chung periodRange() với tab Tổng quan / Đơn hàng (Hôm nay, Hôm qua,
// Tuần này, Tháng này, Ngày tùy chọn); so theo NGÀY địa phương (dstr).
function onlineInDateRange(o) {
  const d = onlineOrderDate(o);
  if (!d) return false;
  const pd = $("#onlinePeriodDate");
  const { from, to } = periodRange(onlineDateFilter, pd ? pd.value : "");
  return inRange(dstr(d), from, to);
}
// Số lượng thực tế sau khi cân (chưa cân thì = số khách đặt).
function onlineActualQty(it) {
  const q = (typeof it.actualQty === "number" ? it.actualQty : it.qty);
  return Math.max(0, Number(q) || 0);
}
// Tổng tiền theo số lượng thực tế + phí ship (làm tròn từng dòng trước khi cộng để khớp tin nhắn Zalo).
function onlineActualTotal(o) {
  const goods = (o.items || []).reduce((s, it) => s + Math.round(onlineActualQty(it) * (Number(it.price) || 0)), 0);
  return goods + Math.round(Number(o.shipFee) || 0);
}
function onlineZaloLink(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  return digits ? `https://zalo.me/${digits}` : "";
}
// Tin nhắn chốt đơn gửi Zalo khách — đúng mẫu Sếp đưa: chào khách, liệt kê
// từng món (Kg thì ghi "Đặt X -> Cân thực tế: Y", món đếm thì chỉ ghi SL),
// tiền hàng thực tế, phí ship kèm địa chỉ, tổng thanh toán, hình thức trả.
function onlineCustomerText(o) {
  const goods = (o.items || []).reduce((s, it) => s + Math.round(onlineActualQty(it) * (Number(it.price) || 0)), 0);
  const ship = Number(o.shipFee) || 0;
  const lines = (o.items || []).map((it, idx) => {
    const q = onlineActualQty(it);
    const unit = String(it.unit || "");
    const isKg = unit.trim().toLowerCase() === "kg";
    const desc = isKg
      ? `${it.name} (Đặt ${DB.roundQty(it.qty)} ${unit} -> Cân thực tế: ${DB.roundQty(q)} ${unit})`
      : `${it.name}: ${DB.roundQty(q)} ${unit}`;
    return `${idx + 1}. ${desc} x ${fmt(it.price)}đ = ${fmt(Math.round(q * (Number(it.price) || 0)))}đ`;
  });
  const sep = "---------------------------";
  const shipLine = o.deliveryMethod === "delivery" && o.customerAddress
    ? `🛵 Phí ship (${o.customerAddress}): ${fmt(ship)}đ`
    : `🛵 Phí ship: ${fmt(ship)}đ`;
  return [
    `FARM PLUS XIN CHỐT ĐƠN HÀNG #${o.code || ""}`,
    `Cảm ơn ${o.customerName || ""} đã đặt hàng tại Farm Plus (13 Trần Quang Khải)!`,
    `Shop đã lựa quả tươi ngon và cân thực tế đơn của mình như sau ạ:`,
    sep,
    ...lines,
    sep,
    `💵 Tiền hàng thực tế: ${fmt(goods)}đ`,
    shipLine,
    `✅ TỔNG THANH TOÁN: ${fmt(goods + ship)}đ`,
    `💳 Hình thức: ${o.payment === "transfer" ? "Chuyển khoản ngân hàng" : "COD (tiền mặt khi nhận hàng)"}`,
    sep,
    `📞 Hotline/Zalo Farm Plus: 0775 657585`,
  ].join("\n");
}
async function copyText(text, msg) {
  try {
    await navigator.clipboard.writeText(text);
    notify(msg || "Đã copy.");
  } catch (e) {
    // Trình duyệt cũ: chọn tay qua ô nhập tạm.
    const ta = document.createElement("textarea");
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); notify(msg || "Đã copy."); }
    catch (e2) { notify("Copy chưa được, thử lại."); }
    ta.remove();
  }
}
async function renderOnlineOrders(forceFetch = false) {
  syncOnlineBellSelect();
  const listEl = $("#onlineList");
  const emptyEl = $("#onlineEmpty");
  if (!DB.isFirebase()) {
    listEl.innerHTML = "";
    emptyEl.hidden = false;
    emptyEl.textContent = "Chế độ demo — không có đơn online (đơn online chỉ có trên Firebase).";
    return;
  }
  // Chỉ gọi fetchOnlineOrders() khi người dùng bấm Làm mới thủ công (forceFetch)
  // hoặc listener onSnapshot chưa sẵn sàng; còn lại dùng luôn onlineOrdersCache để tránh đọc trùng.
  const needFetch = forceFetch === true || !onlineListenerUnsub || !onlineListenerSeeded;
  if (needFetch) {
    listEl.innerHTML = '<p class="muted" style="padding:12px 0">Đang tải đơn online…</p>';
    try {
      onlineOrdersCache = await fetchOnlineOrders();
    } catch (e) {
      console.error("Tải đơn online thất bại:", e);
      listEl.innerHTML = "";
      emptyEl.hidden = false;
      emptyEl.textContent = "Tải đơn online chưa được (" + (e && e.message ? e.message : "lỗi mạng") + "). Bấm Làm mới thử lại.";
      return;
    }
  }
  renderOnlineStats(onlineOrdersCache);
  renderOnlineFilters(onlineOrdersCache);
  // Bỏ các id đã tích mà không còn trong danh sách (đã xóa / không còn sau khi tải lại).
  onlineSelected = new Set([...onlineSelected].filter((id) => onlineOrdersCache.some((o) => o.id === id)));
  // Từ v123: chỉ lọc theo ngày (onlineDateFilter); 4 chip lọc theo trạng thái đã bỏ.
  const shown = onlineOrdersCache.filter((o) => onlineInDateRange(o));
  // Ghi nhớ chữ ký danh sách vừa hiển thị để listener biết khi nào cần tải lại.
  onlineListSig = shown.map((o) => o.id + ":" + o.status).join("|");
  onlineRerenderNeeded = false;
  emptyEl.hidden = shown.length > 0;
  if (!shown.length) {
    listEl.innerHTML = "";
    emptyEl.textContent = onlineOrdersCache.length ? "Không có đơn nào ở mục này." : "Chưa có đơn online nào.";
  } else {
    listEl.innerHTML = shown.map((o) => onlineOrderCardHTML(o)).join("");
    bindOnlineCards(listEl);
  }
  refreshOnlineBadge(onlineOrdersCache);
}
function renderOnlineStats(list) {
  const el = $("#onlineStats");
  if (!el) return;
  const today = list.filter(onlineIsToday);
  const pending = today.filter((o) => o.status === "chờ xác nhận").length;
  // "Đơn hủy" đếm TẤT CẢ đơn đã hủy (không chỉ hôm nay) — đúng như ảnh mẫu.
  const cancelled = list.filter((o) => o.status === "đã hủy").length;
  const done = today.filter((o) => o.status === "hoàn thành").length;
  const revenue = today.filter((o) => o.status === "đã xác nhận" || o.status === "hoàn thành")
    .reduce((s, o) => s + (Number(o.total) || onlineActualTotal(o)), 0);
  el.innerHTML = `
    <div class="stat-card"><div class="stat-label">Chờ gọi chốt đơn (Hôm nay)</div><div class="stat-value">${pending}</div><div class="stat-sub amber">Cần xử lý ngay</div></div>
    <div class="stat-card"><div class="stat-label">Đơn hủy</div><div class="stat-value">${cancelled}</div><div class="stat-sub red">Đã hủy</div></div>
    <div class="stat-card"><div class="stat-label">Đơn hoàn thành (Hôm nay)</div><div class="stat-value">${done}</div><div class="stat-sub green">Thành công</div></div>
    <div class="stat-card"><div class="stat-label">Doanh thu (Hôm nay)</div><div class="stat-value">${fmt(revenue)}đ</div><div class="stat-sub">Đơn online</div></div>`;
}
function renderOnlineFilters(list) {
  const el = $("#onlineFilters");
  if (!el) return;
  // Từ v123: bỏ 4 chip lọc theo trạng thái ("Chờ xử lý / Đã chốt / Hoàn thành /
  // Đã hủy") — thông tin đó đã có ở 4 ô thống kê lớn phía trên. Chỉ giữ ô
  // "Tất cả đơn", số đếm = số đơn trong khoảng ngày đã chọn ở dropdown.
  const inRange = list.filter((o) => onlineInDateRange(o));
  // Ô chọn thời gian đã chuyển lên đầu tab (cạnh ô chọn chuông, gọn + bên
  // phải như tab Tổng quan) — ở đây chỉ còn chip đếm + nút Xóa đơn.
  el.innerHTML = `<div class="online-filters-left">
      <span class="chip active">Tất cả đơn <b>${inRange.length}</b></span>
      ${isAdminUser() ? `<button id="onlineBulkDeleteBtn" class="btn btn-outline" type="button" disabled>🗑️ Xóa đơn</button>` : ""}
    </div>`;
  updateOnlineDeleteBtn();
  // Đồng bộ ô chọn thời gian ở đầu tab với bộ lọc đang dùng.
  const ps = $("#onlinePeriodSelect");
  if (ps) { ps.value = onlineDateFilter; const pd = $("#onlinePeriodDate"); if (pd) pd.hidden = onlineDateFilter !== "custom"; }
  const delBtn = $("#onlineBulkDeleteBtn");
  if (delBtn) delBtn.onclick = () => deleteSelectedOnlineOrders();
}
// Cập nhật nút Xóa đơn theo số đơn đã tích: mờ khi chưa chọn đơn nào,
// hiện số đơn đã chọn trên nút (VD "🗑️ Xóa đơn (2)").
function updateOnlineDeleteBtn() {
  const btn = $("#onlineBulkDeleteBtn");
  if (!btn) return;
  const n = onlineSelected.size;
  btn.disabled = n === 0;
  btn.textContent = n > 0 ? `🗑️ Xóa đơn (${n})` : "🗑️ Xóa đơn";
}
function onlineOrderCardHTML(o) {
  const items = o.items || [];
  const created = onlineOrderDate(o);
  const createdStr = created ? created.toLocaleString("vi-VN") : "";
  const isPending = o.status === "chờ xác nhận";
  const isConfirmed = o.status === "đã xác nhận";
  const rows = items.map((it, idx) => {
    const q = onlineActualQty(it);
    // Bước cân theo đơn vị như toàn app (Kg 0.1, hàng đếm 1) — vẫn gõ tay số lẻ tùy ý.
    const step = String(it.unit || "").trim().toLowerCase() === "kg" ? "0.1" : "1";
    const lineTotal = Math.round(q * (Number(it.price) || 0));
    return `<tr>
      <td><b>${esc(it.name)}</b><br><span class="muted">${fmt(it.price)}đ / ${esc(it.unit || "")}</span></td>
      <td class="num">${DB.roundQty(it.qty)} ${esc(it.unit || "")}</td>
      <td class="num">${isPending
        ? `<input class="online-actual" type="number" min="0" step="${step}" value="${DB.roundQty(q)}" data-order="${esc(o.id)}" data-item="${idx}" aria-label="Số lượng thực tế ${esc(it.name)}"> <span class="muted">${esc(it.unit || "")}</span>`
        : `${DB.roundQty(q)} ${esc(it.unit || "")}`}</td>
      <td class="num"><b data-line-total="${esc(o.id)}-${idx}">${fmt(lineTotal)}đ</b></td>
    </tr>`;
  }).join("");
  const shipFee = Number(o.shipFee) || 0;
  const total = onlineActualTotal(o);
  const zalo = onlineZaloLink(o.customerPhone);
  const isDone = o.status === "hoàn thành";
  return `<div class="card online-card" data-order-card="${esc(o.id)}">
    <div class="online-card-head">
      <div>${isAdminUser() ? `<input type="checkbox" class="online-select" data-online-select="${esc(o.id)}" ${onlineSelected.has(o.id) ? "checked" : ""} aria-label="Chọn đơn ${esc(o.code || "")}"> ` : ""}<b>#${esc(o.code || "")}</b> ${onlineStatusBadge(o.status)} <span class="muted">· 🕐 ${esc(createdStr)}</span></div>
    </div>
    <div class="online-card-body">
      <div class="online-customer">
        <div class="online-sec-title">THÔNG TIN KHÁCH NHẬN HÀNG</div>
        <div>👤 <b>${esc(o.customerName || "")}</b></div>
        <div>📞 ${zalo ? `<a href="${zalo}" target="_blank" rel="noopener">${esc(o.customerPhone || "")}</a>` : esc(o.customerPhone || "")}</div>
        <div>📍 ${esc(o.customerAddress || "—")}</div>
        <div>💳 ${o.payment === "transfer" ? "Chuyển khoản ngân hàng" : "COD (tiền mặt khi nhận hàng)"}</div>
        ${o.note ? `<div class="online-note"><b>Lưu ý của khách:</b> ${esc(o.note)}</div>` : ""}
        <div class="online-actions">
          ${zalo ? `<a class="btn btn-zalo" href="${zalo}" target="_blank" rel="noopener">💬 Mở Zalo khách</a>` : ""}
          ${isPending ? `<button class="btn btn-outline" type="button" data-online-cancel="${esc(o.id)}">Hủy đơn</button>` : ""}
        </div>
      </div>
      <div class="online-weigh">
        <div class="online-sec-title">CÂN SỐ LƯỢNG THỰC TẾ &amp; TÍNH PHÍ SHIP <span class="muted" style="float:right">Nhập số cân thực tế để tự động tính tiền</span></div>
        <table class="online-table">
          <colgroup><col class="col-product"><col class="col-ordered"><col class="col-actual"><col class="col-total"></colgroup>
          <thead><tr><th>Sản phẩm</th><th class="num">Khách đặt</th><th class="num">Số lượng thực tế</th><th class="num">Thành tiền</th></tr></thead>
          <tbody>${rows}</tbody>
          <tfoot><tr><td></td><td></td><td class="num"><label>Phí ship (VNĐ): <input class="online-ship" type="text" inputmode="numeric" value="${fmt(shipFee)}" data-order="${esc(o.id)}" aria-label="Phí ship đơn ${esc(o.code || "")}"></label></td><td></td></tr></tfoot>
        </table>
        <div class="online-ship-row">
          <span class="online-total">Tổng thanh toán sau cân &amp; ship: <b data-order-total="${esc(o.id)}">${fmt(total)}đ</b></span>
        </div>
        <div class="online-actions">
          ${isAdminUser() && (isConfirmed || isDone) ? `<button class="btn btn-outline" type="button" data-online-edit="${esc(o.id)}">✏️ Sửa</button>` : ""}
          <button class="btn btn-outline" type="button" data-online-copy-customer="${esc(o.id)}">📋 Copy tin nhắn chốt đơn gửi Zalo khách</button>
          ${isPending ? `<button class="btn btn-primary" type="button" data-online-transfer="${esc(o.id)}">🖨️ Chuyển qua POS &amp; In đơn</button>` : ""}
          ${isConfirmed ? `<button class="btn btn-primary" type="button" data-online-delivered="${esc(o.id)}">✓ Đã giao xong</button>` : ""}
        </div>
      </div>
    </div>
  </div>`;
}
function bindOnlineCards(listEl) {
  // Sửa số lượng thực tế / phí ship: tính lại tiền ngay, lưu nháp sau 800ms.
  let saveTimer = null;
  const recalc = (orderId) => {
    const o = onlineOrdersCache.find((x) => x.id === orderId);
    if (!o) return;
    const escId = (typeof CSS !== "undefined" && CSS.escape) ? CSS.escape(orderId) : String(orderId).replace(/"/g, '\\"');
    listEl.querySelectorAll(`[data-order="${escId}"].online-actual`).forEach((inp) => {
      const idx = Number(inp.dataset.item);
      const v = Math.max(0, parseFloat(inp.value) || 0);
      if (o.items[idx]) o.items[idx].actualQty = v;
      const lineEl = listEl.querySelector(`[data-line-total="${escId}-${idx}"]`);
      if (lineEl && o.items[idx]) lineEl.textContent = fmt(Math.round(v * (Number(o.items[idx].price) || 0))) + "đ";
    });
    const shipInp = listEl.querySelector(`[data-order="${escId}"].online-ship`);
    if (shipInp) o.shipFee = Math.max(0, readMoneyField(shipInp));
    const totalEl = listEl.querySelector(`[data-order-total="${escId}"]`);
    if (totalEl) totalEl.textContent = fmt(onlineActualTotal(o)) + "đ";
    // Đánh dấu đơn này đang gõ dở (nháp chưa lưu) để listener khỏi tải lại
    // danh sách làm mất số đang gõ; lưu nháp tất cả đơn đang gõ dở sau 800ms.
    onlineDirtyOrders.add(orderId);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { [...onlineDirtyOrders].forEach((id) => saveOnlineDraft(id)); }, 800);
  };
  listEl.querySelectorAll(".online-actual").forEach((inp) => inp.addEventListener("input", () => recalc(inp.dataset.order)));
  listEl.querySelectorAll(".online-ship").forEach((inp) => inp.addEventListener("input", () => { fmtMoneyField(inp); recalc(inp.dataset.order); }));
  listEl.querySelectorAll("[data-online-select]").forEach((cb) => cb.addEventListener("change", () => {
    if (cb.checked) onlineSelected.add(cb.dataset.onlineSelect); else onlineSelected.delete(cb.dataset.onlineSelect);
    updateOnlineDeleteBtn();
  }));
  listEl.querySelectorAll("[data-online-edit]").forEach((b) => (b.onclick = () => editOnlineOrder(b.dataset.onlineEdit)));
  listEl.querySelectorAll("[data-online-transfer]").forEach((b) => (b.onclick = () => transferOnlineOrderToPOS(b.dataset.onlineTransfer)));
  listEl.querySelectorAll("[data-online-delivered]").forEach((b) => (b.onclick = () => markOnlineDelivered(b.dataset.onlineDelivered)));
  listEl.querySelectorAll("[data-online-cancel]").forEach((b) => (b.onclick = () => cancelOnlineOrder(b.dataset.onlineCancel)));
  listEl.querySelectorAll("[data-online-copy-customer]").forEach((b) => (b.onclick = () => {
    const o = onlineOrdersCache.find((x) => x.id === b.dataset.onlineCopyCustomer);
    if (o) copyText(onlineCustomerText(o), "Đã copy tin nhắn chốt đơn — dán vào Zalo khách.");
  }));
}
// Lưu nháp số lượng thực tế + phí ship xuống Firestore (để tải lại không mất).
async function saveOnlineDraft(orderId) {
  const o = onlineOrdersCache.find((x) => x.id === orderId);
  if (!o || o.status !== "chờ xác nhận") { onlineDirtyOrders.delete(orderId); return; }
  try {
    await firebase.firestore().collection("onlineOrders").doc(orderId).update({
      items: (o.items || []).map((it) => ({ ...it, actualQty: onlineActualQty(it) })),
      shipFee: Number(o.shipFee) || 0,
      total: onlineActualTotal(o),
    });
    onlineDirtyOrders.delete(orderId);
    // Vừa lưu xong mà đang có đơn mới chờ tải lại thì tải lại ngay.
    if (!onlineDirtyOrders.size && onlineRerenderNeeded && currentView === "onlineOrders") {
      onlineRerenderNeeded = false;
      renderOnlineOrders();
    }
  } catch (e) { console.warn("Lưu nháp đơn online chưa được:", e); }
}
// Chuyển đơn online qua POS để in và giao hàng (sau khi khách đã đồng ý
// với số lượng thực tế + tổng tiền qua Zalo/điện thoại).
// - Nạp các món (số lượng THỰC TẾ đã cân) vào 1 hóa đơn POS mới, kèm khách,
//   hình thức trả và phí ship; chuyển sang tab Bán hàng.
// - Chưa trừ kho ở đây: kho chỉ trừ khi nhân viên bấm LƯU & IN ở POS.
//   Lúc POS lưu xong, saveOrder sẽ tự đánh dấu đơn online này "đã xác nhận".
// - Nếu nhân viên bỏ hóa đơn POS giữa chừng (không lưu), đơn online vẫn ở
//   "chờ xác nhận" nên không bị mất dấu.
async function transferOnlineOrderToPOS(id) {
  const o = onlineOrdersCache.find((x) => x.id === id);
  if (!o) return;
  if (o.status !== "chờ xác nhận") { notify("Đơn này đã được xử lý rồi."); return; }
  // Kiểm tra lại trạng thái mới nhất trên Firestore trước khi chuyển sang POS (chống 2 máy cùng xử lý 1 đơn).
  if (DB.isFirebase()) {
    try {
      const snap = await firebase.firestore().collection("onlineOrders").doc(id).get();
      if (!snap.exists) { notify("Đơn online này không còn tồn tại."); renderOnlineOrders(); return; }
      const fresh = snap.data();
      if (fresh.status !== "chờ xác nhận") {
        o.status = fresh.status;
        notify("Đơn này đã được máy khác xử lý rồi.");
        renderOnlineOrders();
        return;
      }
    } catch (e) { /* mất mạng thoáng qua: tiếp tục dùng cache */ }
  }
  const total = onlineActualTotal(o);
  // Kiểm tra tồn kho theo số lượng THỰC TẾ trước khi chuyển qua POS.
  const db = DB.get();
  const short = [];
  for (const it of (o.items || [])) {
    const need = onlineActualQty(it);
    const p = db.products.find((x) => x.id === it.productId);
    if (!p) { short.push(`${it.name} (không còn trong kho)`); continue; }
    if ((Number(p.stock) || 0) < need) short.push(`${it.name} (còn ${DB.roundQty(p.stock)} ${p.unit || ""}, cần ${DB.roundQty(need)})`);
  }
  if (short.length) {
    notify("Không đủ hàng để chuyển qua POS: " + short.join("; ") + ".");
    return;
  }
  if (!await confirmBox("Chuyển đơn qua POS", `Chuyển đơn ${o.code} (${fmt(total)}đ) qua POS để in và giao hàng cho ${o.customerName}? Kho sẽ trừ khi bấm LƯU & IN ở POS.`, "Chuyển", "btn-primary")) return;
  // Tìm khách theo SĐT (chuẩn hóa +84 / 0); chưa có thì tạo mới với mã chống trùng.
  let customer = findCustomerByPhone(db, o.customerPhone);
  if (!customer) {
    customer = {
      id: DB.uid("kh"),
      code: nextCustomerCode(db),
      name: o.customerName || "Khách online",
      phone: o.customerPhone || "",
      address: o.customerAddress || "",
      debt: 0, totalBought: 0,
    };
    await DB.put("customers", customer);
  }
  // Nạp món vào hóa đơn POS mới (số lượng thực tế, chia lô FEFO).
  posNewInvoice();
  const inv = posInvoices.find((x) => x.id === posActiveId);
  inv.cart = (o.items || []).map((it) => {
    const p = db.products.find((x) => x.id === it.productId);
    const qty = onlineActualQty(it);
    const line = { productId: it.productId, name: it.name, unit: it.unit, qty, price: it.price, costPrice: p ? p.costPrice : 0, discount: 0, isBundle: false, components: [] };
    if (p && Array.isArray(p.lots) && p.lots.length) allocFEFO(p, line, qty);
    return line;
  });
  inv.customer = customer;
  inv.payment = o.payment === "transfer" ? "transfer" : o.payment === "cod" ? "cod" : "cash";
  inv.shipping = String(Number(o.shipFee) || 0);
  inv.discountType = "amount";
  inv.discountValue = "0";
  // Tiền khách trả: mặc định bằng tổng đơn (trừ ghi nợ thì để 0).
  inv.paid = inv.payment === "debt" ? "0" : String(total);
  inv.paidManual = false;
  posOnlineOrderId = o.id;
  posApplyInvoice(inv);
  showView("pos");
  notify(`Đã chuyển đơn ${o.code} qua POS. Bấm LƯU & IN để lưu đơn và in hóa đơn.`);
}
async function markOnlineDelivered(id) {
  const o = onlineOrdersCache.find((x) => x.id === id);
  if (!o) return;
  if (o.status !== "đã xác nhận") { notify("Đơn này chưa ở trạng thái đã chốt."); return; }
  if (!await confirmBox("Đã giao xong", `Đánh dấu đơn ${o.code} đã giao xong cho ${o.customerName}?`)) return;
  await firebase.firestore().collection("onlineOrders").doc(id).update({ status: "hoàn thành" });
  DB.logActivity(`Giao xong đơn online ${o.code}`, o.total || 0, "🌐");
  notify(`Đơn ${o.code} đã giao xong.`);
  renderOnlineOrders();
}
async function cancelOnlineOrder(id) {
  const o = onlineOrdersCache.find((x) => x.id === id);
  if (!o) return;
  if (o.status !== "chờ xác nhận") { notify("Đơn này đã được xử lý rồi."); return; }
  if (!await confirmBox("Hủy đơn online", `Hủy đơn ${o.code} của ${o.customerName}? Đơn này sẽ không trừ kho.`)) return;
  await firebase.firestore().collection("onlineOrders").doc(id).update({ status: "đã hủy" });
  DB.logActivity(`Hủy đơn online ${o.code}`, 0, "🌐");
  notify(`Đã hủy đơn ${o.code}.`);
  renderOnlineOrders();
}
// Hoàn trả đơn online ĐÃ HOÀN THÀNH (đã qua POS: có posOrderCode).
// - Tìm đơn POS theo o.posOrderCode; chỉ hoàn khi đơn POS đang "completed".
// - Tái dùng returnOrder(pos): hoàn kho theo từng lô + thành phần combo, lập
//   phiếu "Hoàn tiền trả hàng" đúng phương thức (COD chỉ hoàn tiền hàng theo
//   codMethod, tiền mặt/chuyển khoản hoàn đủ doanh thu, ghi nợ trừ công nợ),
//   rồi đổi đơn POS sang trạng thái "returned" như nút Hủy/Trả hàng ở tab Đơn hàng.
// - Không tìm thấy đơn POS / đơn POS không còn "completed": KHÔNG crash,
//   trả về refunded=false để bên gọi vẫn hủy/xóa đơn online bình thường.
// Trả về { refunded, posCode, amount } (amount = số tiền đã hoàn/trừ nợ).
async function refundCompletedOnlineOrder(o) {
  const posCode = o.posOrderCode || "";
  if (!posCode) { console.warn(`Đơn online ${o.code} chưa có posOrderCode — không có kho/tiền để hoàn.`); return { refunded: false, posCode: "", amount: 0 }; }
  // Tải lại chọn lọc khách hàng, sổ quỹ và đơn hàng trước khi tìm đơn POS.
  try { await DB.reloadCollections(["customers", "cashEntries", "orders"]); } catch (e) { /* dùng cache hiện tại nếu mất mạng */ }
  const db = DB.get();
  const pos = db.orders.find((x) => x.code === posCode);
  if (!pos) { console.warn(`Không tìm thấy đơn POS ${posCode} của đơn online ${o.code} — hủy/xóa đơn online, không hoàn kho/tiền.`); return { refunded: false, posCode, amount: 0 }; }
  if (pos.status !== "completed") { console.warn(`Đơn POS ${posCode} đang ở trạng thái "${pos.status}" (không phải completed) — không hoàn lại.`); return { refunded: false, posCode, amount: 0 }; }
  const s = orderStats(pos);
  const amount = pos.payment === "cod" ? s.goods : s.revenue;
  await returnOrder(pos);
  return { refunded: true, posCode, amount };
}
// Nút "✏️ Sửa" (chỉ đơn đã qua POS: "đã xác nhận" / "hoàn thành").
// Mục đích: đơn đã in/ship đi rồi mà khách đổi ý không mua nữa thì vào hủy
// được dù đã hoàn thành trước đó. KHÔNG sửa mặt hàng tại chỗ — khách đổi
// mặt hàng thì hủy đơn cũ rồi tạo đơn mới.
async function editOnlineOrder(id) {
  if (!isAdminUser()) { notify("Chỉ quản trị viên mới được sửa đơn online đã hoàn thành."); return; }
  const o = onlineOrdersCache.find((x) => x.id === id);
  if (!o) return;
  if (!(o.status === "đã xác nhận" || o.status === "hoàn thành")) { notify("Đơn này chưa qua POS nên chưa cần Sửa."); return; }
  const total = onlineActualTotal(o);
  const posCode = o.posOrderCode || "";
  if (!await confirmBox("Sửa đơn online", `Hủy đơn ${o.code} (${fmt(total)}đ) của ${o.customerName}? Hàng sẽ trả lại kho, tiền sẽ trừ lại theo phương thức thanh toán${posCode ? ` (đơn POS ${posCode})` : ""}. Muốn đổi mặt hàng thì hủy đơn này rồi tạo đơn mới.`, "Hủy đơn", "btn-danger")) return;
  const r = await refundCompletedOnlineOrder(o);
  await firebase.firestore().collection("onlineOrders").doc(id).update({ status: "đã hủy" });
  onlineSelected.delete(id);
  DB.logActivity(`Sửa (hủy) đơn online ${o.code}${r.posCode ? ` — hoàn đơn POS ${r.posCode} ${fmt(r.amount)}đ` : " — chưa qua POS, không hoàn kho/tiền"}`, r.amount || 0, "🌐");
  notify(`Đã hủy đơn ${o.code}${r.refunded ? " và hoàn trả kho + tiền." : "."}`);
  renderOnlineOrders();
}
// Nút "🗑️ Xóa đơn" (hàng lọc): xóa hàng loạt các đơn đã tích chọn.
// Đơn đã hoàn thành được hoàn trả kho + tiền trước khi xóa (xem
// refundCompletedOnlineOrder); đơn chưa qua POS thì xóa thẳng. Xóa hẳn khỏi
// Firestore (hard delete) — không khôi phục được.
async function deleteSelectedOnlineOrders() {
  if (!isAdminUser()) { notify("Chỉ quản trị viên mới được xóa đơn online."); return; }
  if (!onlineSelected.size) return;
  const ids = [...onlineSelected];
  const orders = ids.map((id) => onlineOrdersCache.find((x) => x.id === id)).filter(Boolean);
  if (!orders.length) { onlineSelected.clear(); updateOnlineDeleteBtn(); return; }
  if (!await confirmBox("Xóa đơn online", `Xóa ${orders.length} đơn online đã chọn (${orders.map((o) => o.code).join(", ")})? Đơn đã hoàn thành sẽ được hoàn trả kho + tiền trước khi xóa. Không khôi phục được.`)) return;
  let refundedCount = 0;
  for (const o of orders) {
    const r = await refundCompletedOnlineOrder(o);
    if (r.refunded) refundedCount++;
    try {
      await firebase.firestore().collection("onlineOrders").doc(o.id).delete();
      DB.logActivity(`Xóa đơn online ${o.code}${r.posCode ? ` — hoàn đơn POS ${r.posCode} ${fmt(r.amount)}đ` : ""}`, r.amount || 0, "🗑️");
    } catch (e) { console.warn(`Xóa đơn online ${o.code} chưa được:`, e); }
    onlineSelected.delete(o.id);
  }
  notify(`Đã xóa ${orders.length} đơn online${refundedCount ? ` (${refundedCount} đơn đã hoàn trả kho + tiền).` : "."}`);
  renderOnlineOrders();
}
// Đổi trạng thái bằng dropdown: đi qua đúng luồng (hoàn thành thì trừ kho).
// Sau mỗi thao tác đều vẽ lại tab để dropdown hiện đúng trạng thái thật —
// nếu không, khi chuyển qua POS bị thiếu hàng hoặc Sếp bấm Hủy ở hộp xác
// nhận thì dropdown vẫn đứng ở giá trị vừa chọn dù đơn chưa đổi trạng thái.
// ---- Tiếng báo khi có đơn online mới ----
// Nghe TRỰC TIẾP thay đổi từ Firestore (onSnapshot) thay cho kiểm tra mỗi
// 30 giây (v132-dev): khách vừa đặt xong là máy chủ đẩy về trong 1-2 giây.
// Đơn mới → kêu chuông (kiểu chuông Quản trị đã chọn) + hiện thông báo +
// số trên tab nhảy + danh sách tự tải lại nếu đang ở tab Đơn online.
// Lỗi cũ đã sửa: trước đây nếu mở app lúc chưa có đơn chờ nào thì đơn đầu
// tiên tới sẽ KHÔNG kêu chuông (điều kiện onlineKnownPending.size > 0);
// giờ snapshot đầu chỉ nhớ đơn cũ, snapshot sau có đơn mới là kêu ngay.
// Dùng Web Audio API nên không cần file nhạc.
let onlineKnownPending = new Set();
let onlineAudioCtx = null;
let onlineListenerUnsub = null;
let onlineListenerSeeded = false;
let onlineListenerRetries = 0;
let onlineListSig = ""; // id:trạng thái của danh sách đang hiển thị
let onlineDirtyOrders = new Set(); // đơn đang gõ số lượng cân/phí ship, nháp chưa lưu xong
let onlineRerenderNeeded = false; // có đơn mới nhưng đang gõ dở nên chưa tải lại
// ---- Kiểu chuông báo đơn online mới (v147-dev: 7 kiểu, Quản trị chọn) ----
// Ô chọn chuông nằm cạnh nút "Thử chuông" ở đầu tab Đơn online; chỉ Quản trị
// mới thấy + đổi được. Lựa chọn lưu chung trong settings/store
// (DB.get().settings.onlineBell) nên mọi máy nhân viên đều kêu đúng kiểu
// Sếp đã chọn. Mặc định: "long" (dài, ~2,1 giây).
// Chuông to: sóng vuông (square) nghe gắt, dễ nhận biết hơn sóng sine nhẹ
// nhàng; gain 1.0 là mức to nhất không vỡ tiếng. Mỗi kiểu có thể ghi đè
// gain / type / gap (khoảng cách giữa các nốt) / dur (độ dài mỗi nốt).
const ONLINE_BELLS = {
  short: { label: "Ngắn (2 tiếng)", notes: [784, 1047] },
  medium: { label: "Vừa (2 tiếng ×2)", notes: [784, 1047, 784, 1047] },
  long: { label: "Dài (2 tiếng ×3)", notes: [784, 1047, 784, 1047, 784, 1047] },
  triple: { label: "3 nốt (Sol–Đô–Mi ×2)", notes: [784, 1047, 1319, 784, 1047, 1319] },
  urgent: { label: "Gấp, to (2 tông ×4)", notes: [880, 1319, 880, 1319, 880, 1319, 880, 1319], type: "square", gain: 1, gap: 0.2, dur: 0.18 },
  alarm: { label: "Báo động (dồn dập ×6)", notes: [1568, 1568, 1568, 1568, 1568, 1568], type: "square", gain: 1, gap: 0.15, dur: 0.13 },
  loudlong: { label: "To, dài (2 tiếng ×4)", notes: [784, 1047, 784, 1047, 784, 1047, 784, 1047], gain: 1 },
};
// Âm lượng chuông báo đơn mới (v147-dev: 0.9, tăng từ 0.4 — chuông cũ kêu
// quá nhỏ, nhân viên đang bận nghe không kịp).
const ONLINE_BELL_GAIN = 0.9;
const ONLINE_BELL_DEFAULT = "long";
function getOnlineBell() {
  const k = (DB.get().settings || {}).onlineBell;
  return ONLINE_BELLS[k] ? k : ONLINE_BELL_DEFAULT;
}
function playNewOrderSound() {
  try {
    if (typeof AudioContext === "undefined" && typeof webkitAudioContext === "undefined") return;
    if (!onlineAudioCtx) onlineAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (onlineAudioCtx.state === "suspended") onlineAudioCtx.resume();
    const ctx = onlineAudioCtx;
    const bell = ONLINE_BELLS[getOnlineBell()];
    const gain = bell.gain || ONLINE_BELL_GAIN;
    const gap = bell.gap || 0.35;
    const dur = bell.dur || 0.3;
    // Mỗi nốt dài dur, nốt sau bắt đầu sau nốt trước gap.
    bell.notes.forEach((freq, i) => {
      const delay = i * gap;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = bell.type || "sine";
      osc.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + delay);
      g.gain.exponentialRampToValueAtTime(gain, ctx.currentTime + delay + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + delay + dur - 0.02);
      osc.connect(g); g.connect(ctx.destination);
      osc.start(ctx.currentTime + delay);
      osc.stop(ctx.currentTime + delay + dur);
    });
  } catch (e) { console.warn("Không phát được tiếng báo đơn mới:", e); }
}
// Đồng bộ ô chọn chuông ở đầu tab Đơn online: chỉ Quản trị mới thấy;
// nhân viên chỉ thấy nút "Thử chuông" (nghe thử kiểu chuông đang chọn).
// Nút "Mở trang bán hàng" thì ngược lại: chỉ nhân viên mới thấy (Quản trị
// đã có nút này trong tab Cài đặt Website) — v131-dev.
function syncOnlineBellSelect() {
  const shopBtn = $("#onlineShopLinkBtn");
  if (shopBtn) shopBtn.style.display = isAdminUser() ? "none" : "";
  const sel = $("#onlineBellSelect");
  if (!sel) return;
  sel.hidden = !isAdminUser();
  sel.value = getOnlineBell();
  sel.onchange = () => setOnlineBell(sel.value);
}
async function setOnlineBell(key) {
  if (!isAdminUser()) return;
  if (!ONLINE_BELLS[key]) key = ONLINE_BELL_DEFAULT;
  const s = DB.get().settings || {};
  s.onlineBell = key;
  try { await DB.put("settings", s); } catch (e) { notify("Lưu kiểu chuông chưa được, kiểm tra mạng rồi thử lại."); return; }
  playNewOrderSound(); // nghe thử ngay kiểu vừa chọn
}
// Chữ ký của danh sách đang hiển thị (sau lọc ngày): đổi là cần tải lại.
function onlineListSignature(list) {
  return list.filter((o) => onlineInDateRange(o)).map((o) => o.id + ":" + o.status).join("|");
}
// Nghe đơn online mới theo thời gian thực (v132-dev): Firestore đẩy thay đổi
// về trong 1-2 giây thay cho kiểm tra mỗi 30 giây như trước.
function startOnlineOrderListener() {
  if (!DB.isFirebase() || onlineListenerUnsub) return;
  const q = firebase.firestore().collection("onlineOrders").orderBy("createdAt", "desc").limit(50);
  onlineListenerUnsub = q.onSnapshot((snap) => {
    onlineListenerRetries = 0;
    const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    onlineOrdersCache = list;
    const pending = list.filter((o) => o.status === "chờ xác nhận");
    const fresh = pending.filter((o) => !onlineKnownPending.has(o.id));
    if (!onlineListenerSeeded) {
      // Snapshot đầu sau khi mở app: chỉ nhớ các đơn đang chờ, không kêu.
      onlineListenerSeeded = true;
    } else if (fresh.length) {
      playNewOrderSound();
      notify(`🔔 Có ${fresh.length} đơn online mới: ${fresh.map((o) => o.code).join(", ")} — vào tab Đơn online để xử lý.`);
    }
    onlineKnownPending = new Set(pending.map((o) => o.id));
    refreshOnlineBadge(list);
    // Danh sách hiển thị thay đổi thì vẽ lại ngay từ onlineOrdersCache (KHÔNG fetch lại).
    const sig = onlineListSignature(list);
    if (sig !== onlineListSig) {
      if (currentView === "onlineOrders" && !onlineDirtyOrders.size) renderOnlineOrders(false);
      else onlineRerenderNeeded = true;
    }
  }, (err) => {
    console.warn("Nghe đơn online mới chưa được:", err);
    // Ngắt hẳn luồng listener cũ trước khi gán null và thử gắn lại sau 30 giây.
    const prevUnsub = onlineListenerUnsub;
    onlineListenerUnsub = null;
    try { if (typeof prevUnsub === "function") prevUnsub(); } catch (_) {}
    if (onlineListenerRetries < 5) {
      onlineListenerRetries++;
      setTimeout(() => startOnlineOrderListener(), 30000);
    }
  });
  // Trình duyệt chỉ cho phát tiếng sau khi người dùng đã chạm/click vào app.
  // Mở sẵn AudioContext ở lần chạm đầu để lúc có đơn mới là kêu được ngay.
  const unlock = () => {
    try {
      if (!onlineAudioCtx) onlineAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (onlineAudioCtx.state === "suspended") onlineAudioCtx.resume();
    } catch (e) {}
    document.removeEventListener("pointerdown", unlock);
  };
  document.addEventListener("pointerdown", unlock);
}
async function refreshOnlineBadge(cache) {
  // Số đơn chờ xác nhận hiện trên CẢ 2 chỗ: tab Đơn online ở thanh trên
  // (máy tính) và tab Đơn online ở thanh dưới (điện thoại) — cùng class
  // .onlineBadge (v130-dev).
  const badges = $$(".onlineBadge");
  if (!badges.length) return;
  try {
    const list = cache || await fetchOnlineOrders();
    const n = list.filter((o) => o.status === "chờ xác nhận").length;
    badges.forEach((b) => { b.hidden = n <= 0; b.textContent = String(n); });
  } catch (e) { badges.forEach((b) => { b.hidden = true; }); }
}

// ---------- Tab "Cài đặt Website": chỉnh sửa giao diện trang bán hàng ----------
// Cài đặt giao diện lưu ở Firestore collection "shopSettings", doc "main":
// heroImage, slogan1, slogan2, logoImage, storeName, tagline1 (1 dòng giới
// thiệu; tagline2 cũ nếu còn thì nối vào tagline1), heroPosition (0–100,
// vị trí dọc của ảnh bìa).
// Thiếu field nào thì trang shop giữ mặc định trong HTML của nó.
// Thứ tự hiển thị: category.shopOrder, product.shopOrder (số, tăng dần).
const SHOP_SETTINGS_DEFAULTS = {
  slogan1: "CHU ĐÁO TỪNG QUẢ,",
  slogan2: "CHẤT LƯỢNG TỪNG ĐƠN.",
  storeName: "Farm Plus",
  tagline1: "Trái cây - thực phẩm nhập khẩu - Giỏ quà biếu tặng",
  reviews: [
    { name: "Chị Lan Anh", text: "Trái cây tươi, đóng gói cẩn thận, giao đúng hẹn. Mình đặt giỏ quà biếu sếp, ai cũng khen đẹp và ngon." },
    { name: "Anh Minh Tuấn", text: "Cherry và nho rất ngon, giá hợp lý. Đặt online tiện, nhân viên gọi xác nhận nhanh, giao trong buổi." },
    { name: "Chị Thu Hà", text: "Mình mua thường xuyên ở đây, trái cây lúc nào cũng tươi. Có hôm hết hàng nhân viên còn gọi báo trước." },
  ],
};
async function getShopSettings() {
  try {
    const doc = await firebase.firestore().collection("shopSettings").doc("main").get();
    return doc.exists ? doc.data() : {};
  } catch (e) { console.warn("Không tải được cài đặt web:", e); return {}; }
}
async function saveShopSettings(patch, msg) {
  if (!isAdminUser()) { notify("Chỉ quản trị viên mới được thay đổi Cài đặt Website."); return; }
  await firebase.firestore().collection("shopSettings").doc("main").set(patch, { merge: true });
  if (msg) notify(msg);
}
// Ảnh mặc định của shop (ảnh bìa + logo đang nhúng trong shop/index.html).
// Lấy 1 lần từ trang shop thật rồi nhớ lại, để khung xem trước giống hệt shop.
let shopDefaultsCache = null;
async function getShopDefaults() {
  if (shopDefaultsCache) return shopDefaultsCache;
  shopDefaultsCache = {};
  try {
    const html = await (await fetch("./shop/")).text();
    const hero = html.match(/background-image:url\(data:image\/jpeg;base64,([A-Za-z0-9+/=]+)\)/);
    if (hero) shopDefaultsCache.heroImage = "data:image/jpeg;base64," + hero[1];
    const logo = html.match(/id="shopLogo"[^>]*src="data:image\/jpeg;base64,([^"]+)"/);
    if (logo) shopDefaultsCache.logoImage = "data:image/jpeg;base64," + logo[1];
  } catch (e) { console.warn("Không tải được ảnh mặc định của shop:", e); }
  return shopDefaultsCache;
}
// Nén ảnh cho web: ảnh bìa tối đa 1600px, logo tối đa 512px, JPEG nền trắng.
function resizeShopImage(file, maxDim, quality) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        URL.revokeObjectURL(url);
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const cv = document.createElement("canvas");
        cv.width = w; cv.height = h;
        const ctx = cv.getContext("2d");
        ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(cv.toDataURL("image/jpeg", quality));
      } catch (e) { reject(e); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Không đọc được ảnh.")); };
    img.src = url;
  });
}
// Thứ tự hiển thị: shopOrder (số) tăng dần; chưa có thì 1e9 rồi xếp theo
// tiebreak — GIỐNG HỆT shop thật (shop.js: món theo mã giảm dần, nhóm
// theo tên). Khung xem trước và shop khách phải xếp cùng 1 thứ tự thì
// Sếp thấy sao, khách thấy vậy (v129-dev).
function shopOrderOf(item) {
  return (typeof item.shopOrder === "number" ? item.shopOrder : 1e9);
}
function sortByShopOrder(list, tiebreak) {
  return list.map((x, i) => [x, i]).sort((a, b) => {
    const d = shopOrderOf(a[0]) - shopOrderOf(b[0]);
    return d !== 0 ? d : tiebreak(a[0], b[0]);
  }).map(([x]) => x);
}
// Đổi vị trí: viết lại shopOrder = 0,1,2,... cho cả danh sách theo thứ tự mới.
async function reorderShopItems(coll, ordered) {
  if (!isAdminUser()) return;
  await Promise.all(ordered.map((item, i) => {
    item.shopOrder = i;
    return DB.put(coll, item);
  }));
}
function shopStockOk(p) {
  return !p.isBundle && DB.roundQty(p.stock) >= 1; // chỉ món còn từ 1 đơn vị trở lên mới lên web
}

async function renderShopSettings() {
  if (!isAdminUser()) return;
  const db = DB.get();
  // Nút đồng bộ toàn bộ products -> publicProducts (chỉ Quản trị thấy/bấm).
  const syncBtn = $("#syncPublicProductsBtn");
  if (syncBtn) {
    syncBtn.hidden = !DB.isFirebase();
    syncBtn.onclick = async () => {
      if (!isAdminUser()) { notify("Chỉ quản trị viên mới được đồng bộ hàng hóa lên web."); return; }
      if (!DB.isFirebase()) { notify("Chế độ demo không cần đồng bộ Firestore."); return; }
      syncBtn.disabled = true;
      const oldText = syncBtn.textContent;
      syncBtn.textContent = "⏳ Đang đồng bộ…";
      try {
        const res = await DB.syncAllPublicProducts((done, total) => {
          syncBtn.textContent = `⏳ Đang đồng bộ… ${done}/${total}`;
        });
        notify(`Đã đồng bộ ${res.synced} mặt hàng lên trang bán hàng (ẩn giá vốn, lô, HSD)${res.removed ? ` và dọn ${res.removed} mục thừa` : ""}.`);
      } catch (err) {
        console.error("Đồng bộ publicProducts thất bại:", err);
        notify(`Đồng bộ chưa xong (${(err && err.message) || "lỗi mạng"}). Thử lại sau.`);
      } finally {
        syncBtn.disabled = false;
        syncBtn.textContent = oldText;
      }
    };
  }
  const settings = await getShopSettings();
  const defaults = await getShopDefaults();
  // --- Điền form ở cột trái (không đè lên ô đang gõ) ---
  const heroThumb = $("#shopHeroThumb");
  if (heroThumb) {
    const src = settings.heroImage || defaults.heroImage;
    if (src) { heroThumb.src = src; heroThumb.style.display = ""; }
    else heroThumb.style.display = "none";
  }
  const logoThumb = $("#shopLogoThumb");
  if (logoThumb) {
    const src = settings.logoImage || defaults.logoImage;
    if (src) { logoThumb.src = src; logoThumb.style.display = ""; }
    else logoThumb.style.display = "none";
  }
  const setVal = (id, v) => {
    const el = $(id);
    if (el && document.activeElement !== el) el.value = v;
  };
  setVal("#shopSlogan1", settings.slogan1 ?? SHOP_SETTINGS_DEFAULTS.slogan1);
  setVal("#shopSlogan2", settings.slogan2 ?? SHOP_SETTINGS_DEFAULTS.slogan2);
  setVal("#shopStoreName", settings.storeName ?? SHOP_SETTINGS_DEFAULTS.storeName);
  // Câu giới thiệu chỉ 1 dòng: nối tagline1 + tagline2 cũ (nếu còn) bằng " - ".
  const tagJoined = [settings.tagline1, settings.tagline2].filter((x) => x && String(x).trim()).join(" - ") || SHOP_SETTINGS_DEFAULTS.tagline1;
  setVal("#shopTagline1", tagJoined);

  // --- Đổi ảnh bìa / logo (cả nút ở cột trái lẫn nút 📷 ở góc ảnh xem trước) ---
  const heroFile = $("#shopHeroFile");
  if (heroFile) heroFile.onchange = async () => {
    const f = heroFile.files && heroFile.files[0];
    if (!f) return;
    try {
      const dataUrl = await resizeShopImage(f, 1600, 0.82);
      if (dataUrl.length > 900000) { notify("Ảnh bìa vẫn quá lớn, chọn ảnh nhẹ hơn."); return; }
      await saveShopSettings({ heroImage: dataUrl }, "Đã đổi ảnh bìa.");
      renderShopSettings();
    } catch (e) { console.error(e); notify("Đổi ảnh bìa chưa xong, thử ảnh khác."); }
    heroFile.value = "";
  };
  const logoFile = $("#shopLogoFile");
  if (logoFile) logoFile.onchange = async () => {
    const f = logoFile.files && logoFile.files[0];
    if (!f) return;
    try {
      const dataUrl = await resizeShopImage(f, 512, 0.85);
      await saveShopSettings({ logoImage: dataUrl }, "Đã đổi logo.");
      renderShopSettings();
    } catch (e) { console.error(e); notify("Đổi logo chưa xong, thử ảnh khác."); }
    logoFile.value = "";
  };
  const heroReset = $("#shopHeroResetBtn");
  if (heroReset) heroReset.onclick = async () => {
    if (!isAdminUser()) { notify("Chỉ quản trị viên mới được thay đổi Cài đặt Website."); return; }
    await firebase.firestore().collection("shopSettings").doc("main").update({ heroImage: firebase.firestore.FieldValue.delete() });
    notify("Đã về ảnh bìa mặc định.");
    renderShopSettings();
  };
  const logoReset = $("#shopLogoResetBtn");
  if (logoReset) logoReset.onclick = async () => {
    if (!isAdminUser()) { notify("Chỉ quản trị viên mới được thay đổi Cài đặt Website."); return; }
    await firebase.firestore().collection("shopSettings").doc("main").update({ logoImage: firebase.firestore.FieldValue.delete() });
    notify("Đã về logo mặc định.");
    renderShopSettings();
  };
  const sloganSave = $("#shopSloganSaveBtn");
  if (sloganSave) sloganSave.onclick = async () => {
    await saveShopSettings({ slogan1: $("#shopSlogan1").value.trim(), slogan2: $("#shopSlogan2").value.trim() }, "Đã lưu slogan.");
    renderShopSettings();
  };
  const brandSave = $("#shopBrandSaveBtn");
  if (brandSave) brandSave.onclick = async () => {
    await saveShopSettings({
      storeName: $("#shopStoreName").value.trim() || SHOP_SETTINGS_DEFAULTS.storeName,
      tagline1: $("#shopTagline1").value.trim(),
      // Xóa tagline2 cũ — giờ câu giới thiệu chỉ còn 1 dòng (tagline1).
      tagline2: firebase.firestore.FieldValue.delete(),
    }, "Đã lưu tên & giới thiệu.");
    renderShopSettings();
  };

  // --- Đánh giá từ khách hàng (3 ô: ảnh + tên + nội dung) ---
  const reviewsList = $("#shopReviewsList");
  if (reviewsList) {
    const cur = (Array.isArray(settings.reviews) && settings.reviews.length ? settings.reviews : SHOP_SETTINGS_DEFAULTS.reviews).slice(0, 3);
    reviewsList.innerHTML = cur.map((r, i) => {
      const revAv = safeImgUrl(r.avatar);
      return `<div class="shop-review-edit">
      <div class="shop-review-row">
        <div class="shop-review-ava">
          <div class="shop-review-thumb" id="shopRevThumb${i}">${revAv ? `<img src="${esc(revAv)}" alt="Ảnh khách hàng"><button type="button" class="shop-review-del" data-del-rev="${i}" title="Xóa ảnh">✕</button>` : `<span class="shop-review-ph">🖼️</span>`}</div>
          <label class="shop-text-btn" for="shopRevImg${i}" style="cursor:pointer">Tải ảnh lên</label>
          <input id="shopRevImg${i}" type="file" accept="image/*" hidden>
          <input id="shopRevAvatar${i}" type="hidden" value="${esc(revAv)}">
        </div>
        <div class="shop-review-id">
          <div class="shop-review-head">Đánh giá ${i + 1} <span class="muted">★★★★★</span></div>
          <input id="shopRevName${i}" type="text" autocomplete="off" placeholder="Tên khách" value="${esc(r.name || "")}">
        </div>
      </div>
      <textarea id="shopRevText${i}" rows="2" placeholder="Nội dung đánh giá">${esc(r.text || "")}</textarea>
    </div>`;
    }).join("");
    // Tải ảnh khách hàng: resize nhỏ (256px) rồi hiện ngay ở ô vuông; bấm ✕ để xóa.
    const bindRevDel = (i) => {
      const del = reviewsList.querySelector(`[data-del-rev="${i}"]`);
      if (del) del.onclick = () => {
        const hid = $("#shopRevAvatar" + i);
        if (hid) hid.value = "";
        const thumb = $("#shopRevThumb" + i);
        if (thumb) thumb.innerHTML = `<span class="shop-review-ph">🖼️</span>`;
      };
    };
    [0, 1, 2].forEach((i) => {
      const fileInput = $("#shopRevImg" + i);
      if (fileInput) fileInput.onchange = async () => {
        const f = fileInput.files && fileInput.files[0];
        if (!f) return;
        try {
          const dataUrl = await resizeShopImage(f, 256, 0.85);
          const hid = $("#shopRevAvatar" + i);
          if (hid) hid.value = dataUrl;
          const thumb = $("#shopRevThumb" + i);
          if (thumb) {
            thumb.innerHTML = `<img src="${esc(dataUrl)}" alt="Ảnh khách hàng"><button type="button" class="shop-review-del" data-del-rev="${i}" title="Xóa ảnh">✕</button>`;
            bindRevDel(i);
          }
        } catch (e) { console.error(e); notify("Tải ảnh chưa xong, thử ảnh khác."); }
        fileInput.value = "";
      };
      bindRevDel(i);
    });
  }
  const reviewsSave = $("#shopReviewsSaveBtn");
  if (reviewsSave) reviewsSave.onclick = async () => {
    const reviews = [0, 1, 2].map((i) => {
      const avatar = $("#shopRevAvatar" + i) ? $("#shopRevAvatar" + i).value.trim() : "";
      const rev = {
        name: ($("#shopRevName" + i) ? $("#shopRevName" + i).value.trim() : "") || SHOP_SETTINGS_DEFAULTS.reviews[i].name,
        text: ($("#shopRevText" + i) ? $("#shopRevText" + i).value.trim() : "") || SHOP_SETTINGS_DEFAULTS.reviews[i].text,
      };
      if (avatar) rev.avatar = avatar;
      return rev;
    });
    await saveShopSettings({ reviews }, "Đã lưu đánh giá.");
    renderShopSettings();
  };

  renderWebShopPreview(db, settings, defaults);
  renderShopCatList(db);
}

// Nhóm nào trong khung xem trước đã bấm "Xem thêm" (giữ qua các lần vẽ lại).
const shopPreviewExpanded = new Set();
// Đổi vị trí món trong nhóm (v129-dev): nút trên từng ô sản phẩm ở khung
// xem trước — Lên đầu / Lên trên 1 bậc / Xuống dưới 1 bậc. Viết lại
// shopOrder = 0,1,2,... cho các món còn hàng của nhóm (như đổi vị trí
// nhóm hàng). Trả về {moved, name, newIdx}; không đổi được thì moved=false.
// Danh sách món của 1 nhóm theo đúng thứ tự web (dùng chung cho nút ↑ ↓
// và kéo thả) — món hết hàng không lên web nên không có trong danh sách.
function shopGroupList(catId) {
  const db = DB.get();
  return sortByShopOrder(
    db.products.filter((p) => p.categoryId === catId && shopStockOk(p)),
    (a, b) => String(b.code || "").localeCompare(String(a.code || "")));
}
async function moveShopProduct(pid, catId, mode) {
  if (!isAdminUser()) return { moved: false };
  const list = shopGroupList(catId);
  const idx = list.findIndex((p) => p.id === pid);
  if (idx < 0) return { moved: false };
  const p = list[idx];
  let newIdx = idx;
  if (mode === "top") { if (idx === 0) return { moved: false }; list.splice(0, 0, list.splice(idx, 1)[0]); newIdx = 0; }
  else if (mode === "up") { if (idx === 0) return { moved: false }; const t = list[idx - 1]; list[idx - 1] = list[idx]; list[idx] = t; newIdx = idx - 1; }
  else if (mode === "down") { if (idx === list.length - 1) return { moved: false }; const t = list[idx + 1]; list[idx + 1] = list[idx]; list[idx] = t; newIdx = idx + 1; }
  else return { moved: false };
  await reorderShopItems("products", list);
  return { moved: true, name: p.name, newIdx };
}

// Khung xem trước trực tiếp: vẽ đúng như shop thật (ảnh bìa + slogan,
// logo + tên + giới thiệu, rồi các nhóm hàng). Nút 📷 ở góc ảnh bìa/logo
// để đổi ảnh ngay tại chỗ (kiểu Facebook); kéo ảnh bìa lên/xuống để
// chỉnh vị trí hiển thị, thả ra là tự lưu.
function renderWebShopPreview(db, settings, defaults) {
  const wrap = $("#webshopPreview");
  if (!wrap) return;
  const heroImg = safeImgUrl(settings.heroImage || defaults.heroImage || "");
  const logoImg = safeImgUrl(settings.logoImage || defaults.logoImage || "");
  const slogan1 = settings.slogan1 ?? SHOP_SETTINGS_DEFAULTS.slogan1;
  const slogan2 = settings.slogan2 ?? SHOP_SETTINGS_DEFAULTS.slogan2;
  const storeName = settings.storeName ?? SHOP_SETTINGS_DEFAULTS.storeName;
  // Câu giới thiệu chỉ 1 dòng: nối tagline1 + tagline2 cũ (nếu còn) bằng " - ".
  const tag = [settings.tagline1, settings.tagline2].filter((x) => x && String(x).trim()).join(" - ") || SHOP_SETTINGS_DEFAULTS.tagline1;
  const heroPos = (typeof settings.heroPosition === "number" ? settings.heroPosition : 50);
  const cats = sortByShopOrder(db.categories.filter((c) => c.shopVisible !== false), (a, b) => String(a.name || "").localeCompare(String(b.name || ""), "vi"));
  const fmtMoney = (n) => Math.round(Number(n) || 0).toLocaleString("vi-VN");
  const fmtQty = (q) => DB.roundQty(q).toLocaleString("vi-VN", { maximumFractionDigits: 3 });
  let groupsHtml = "";
  for (const c of cats) {
    // allItems = toàn bộ món còn hàng của nhóm (đúng thứ tự shop thật);
    // hiển thị tối đa 8 món như shop, bấm "Xem thêm" thì mở hết (v129-dev).
    const allItems = sortByShopOrder(
      db.products.filter((p) => p.categoryId === c.id && shopStockOk(p)),
      (a, b) => String(b.code || "").localeCompare(String(a.code || "")));
    if (!allItems.length) continue;
    const expanded = shopPreviewExpanded.has(c.id);
    const items = expanded ? allItems : allItems.slice(0, 8);
    groupsHtml += `<section class="pv-group" data-pv-group="${esc(c.id)}">
      <div class="pv-group-head"><h2>${esc(c.name)}</h2><div class="gcount">${allItems.length} món còn hàng</div></div>
      <div class="pv-grid">${items.map((p) => {
        const idx = allItems.findIndex((q) => q.id === p.id);
        const pImg = safeImgUrl(p.image);
        return `<div class="pv-card">
        <div class="pv-thumb">${pImg ? `<img src="${esc(pImg)}" alt="">` : "🖼️"}</div>
        <div class="pv-body"><div class="pv-name">${esc(p.name)}</div>
        <div class="pv-move">
          <button class="pv-mv" type="button" data-mv="top" data-pid="${esc(p.id)}" data-cat="${esc(c.id)}" ${idx === 0 ? "disabled" : ""} title="Đưa lên đầu nhóm">⤒ Lên đầu</button>
          <button class="pv-mv" type="button" data-mv="up" data-pid="${esc(p.id)}" data-cat="${esc(c.id)}" ${idx === 0 ? "disabled" : ""} title="Lên trên 1 bậc">↑ Lên trên</button>
          <button class="pv-mv" type="button" data-mv="down" data-pid="${esc(p.id)}" data-cat="${esc(c.id)}" ${idx === allItems.length - 1 ? "disabled" : ""} title="Xuống dưới 1 bậc">↓ Xuống dưới</button>
        </div>
        <div class="pv-price">${fmtMoney(p.price)}đ / ${esc(p.unit)}</div></div>
      </div>`;
      }).join("")}</div>
      ${allItems.length > 8 && !expanded ? `<div class="pv-more-wrap"><button class="pv-more" type="button" data-pv-more="${esc(c.id)}">Xem thêm ${allItems.length - 8} món ↓</button></div>` : ""}
    </section>`;
  }
  // Đánh giá từ khách hàng (3 ô, sửa ở cột trái trong tab Cài đặt Website).
  const reviews = (Array.isArray(settings.reviews) && settings.reviews.length ? settings.reviews : SHOP_SETTINGS_DEFAULTS.reviews).slice(0, 3);
  const revColors = ["#43a047", "#0288d1", "#ec407a"];
  const reviewsHtml = `<section class="pv-reviews">
    <p class="pv-eyebrow">Đánh giá từ khách hàng</p>
    <h2>Khách hàng nói gì về Farm Plus</h2>
    <div class="pv-rev-grid">${reviews.map((r, i) => {
      const initials = String(r.name || "?").replace(/^(Chị|Anh|Cô|Chú|Bác)\s+/i, "").split(/\s+/).map((w) => w[0] || "").join("").slice(0, 2).toUpperCase() || "?";
      // Có ảnh khách hàng thì hiện ảnh, không có thì hiện viết tắt như cũ.
      const avUrl = safeImgUrl(r.avatar);
      const avt = avUrl ? `<span class="pv-rev-avt"><img src="${esc(avUrl)}" alt=""></span>` : `<span class="pv-rev-avt" style="background:${revColors[i % 3]}">${esc(initials)}</span>`;
      return `<div class="pv-rev-card">
        <div class="pv-rev-top">${avt}<span><span class="pv-rev-name">${esc(r.name || "")}</span><span class="pv-rev-stars">★★★★★</span></span></div>
        <p class="pv-rev-text">“${esc(r.text || "")}”</p>
      </div>`;
    }).join("")}</div>
  </section>`;
  wrap.innerHTML = `
    <div class="pv-hero" id="pvHero" style="${heroImg ? `background-image:url('${esc(heroImg)}');` : ""}background-position:center ${heroPos}%">
      <h1>${esc(slogan1)}<br><span class="tone">${esc(slogan2)}</span></h1>
      <span class="pv-drag-hint">Kéo ảnh lên/xuống để chỉnh vị trí</span>
    </div>
    <div class="pv-head">
      <div class="pv-brand">
        <span class="pv-logo-wrap">${logoImg ? `<img class="pv-logo" src="${esc(logoImg)}" alt="Logo">` : `<span class="pv-logo-fallback">F</span>`}</span>
        <span><span class="pv-name">${esc(storeName)}</span>
        <span class="pv-tag">${esc(tag)}</span></span>
      </div>
      <span class="pv-cart">🛒 Giỏ hàng <b>0</b></span>
    </div>
    ${groupsHtml || '<p class="muted" style="padding:16px">Chưa có mặt hàng nào đủ 1 đơn vị tồn để lên web.</p>'}
    ${reviewsHtml}
    <p class="muted" style="padding:0 16px 16px">Đây là khung xem trước — khách không bấm mua được ở đây. Mở trang bán hàng thật bằng nút “Mở trang bán hàng” ở trên.</p>`;

  // Nút "Xem thêm" từng nhóm (giống shop thật) + nút đổi vị trí món (v129-dev).
  wrap.querySelectorAll("[data-pv-more]").forEach((b) => (b.onclick = () => {
    shopPreviewExpanded.add(b.dataset.pvMore);
    renderShopSettings();
  }));
  wrap.querySelectorAll("[data-mv]").forEach((b) => (b.onclick = async () => {
    const res = await moveShopProduct(b.dataset.pid, b.dataset.cat, b.dataset.mv);
    if (!res.moved) return;
    // Món vừa đổi mà rơi khỏi 8 ô đầu thì mở rộng nhóm để Sếp thấy nó ở đâu.
    if (res.newIdx >= 8) shopPreviewExpanded.add(b.dataset.cat);
    DB.logActivity(`Đổi vị trí món “${res.name}” trên web bán hàng`, 0, "🌐");
    notify(`Đã đổi vị trí “${res.name}”.`);
    renderShopSettings();
  }));

  // Kéo ảnh bìa lên/xuống để chỉnh vị trí hiển thị (kiểu Facebook).
  const hero = $("#pvHero");
  if (hero && heroImg) {
    let dragging = false, startY = 0, startPos = heroPos, curPos = heroPos;
    const setPos = (p) => {
      curPos = Math.max(0, Math.min(100, p));
      hero.style.backgroundPosition = `center ${curPos}%`;
    };
    hero.addEventListener("pointerdown", (e) => {
      dragging = true; startY = e.clientY; startPos = curPos;
      hero.setPointerCapture(e.pointerId);
      hero.style.cursor = "grabbing";
    });
    hero.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const rect = hero.getBoundingClientRect();
      // Kéo xuống = thấy phần trên của ảnh (pos giảm); kéo lên = thấy phần dưới (pos tăng).
      setPos(startPos - ((e.clientY - startY) / Math.max(1, rect.height)) * 100);
    });
    const endDrag = async () => {
      if (!dragging) return;
      dragging = false;
      hero.style.cursor = "";
      if (Math.abs(curPos - startPos) >= 1) {
        await saveShopSettings({ heroPosition: Math.round(curPos) });
        notify("Đã lưu vị trí ảnh bìa.");
      }
    };
    hero.addEventListener("pointerup", endDrag);
    hero.addEventListener("pointercancel", () => { dragging = false; hero.style.cursor = ""; setPos(startPos); });
  }
}

function renderShopCatList(db) {
  const el = $("#shopCatList");
  if (!el) return;
  const cats = sortByShopOrder(db.categories, (a, b) => String(a.name || "").localeCompare(String(b.name || ""), "vi"));
  // Mỗi nhóm chỉ hiện tên (gọn) + công tắc hiển thị/ẩn + ↑ ↓ đổi vị trí.
  el.innerHTML = cats.map((c, i) => {
    const visible = c.shopVisible !== false;
    return `<div class="shop-cat-row">
      <span class="shop-cat-name">${esc(c.name)}</span>
      <label class="switch" title="${visible ? "Đang hiển thị trên web — bấm để ẩn" : "Đang ẩn khỏi web — bấm để hiển thị"}">
        <input type="checkbox" data-shop-cat="${c.id}" ${visible ? "checked" : ""}>
        <span class="slider"></span>
      </label>
      <span class="shop-move">
        <button class="btn btn-ghost shop-mv" type="button" data-cat-up="${c.id}" ${i === 0 ? "disabled" : ""} title="Lên trên">↑</button>
        <button class="btn btn-ghost shop-mv" type="button" data-cat-down="${c.id}" ${i === cats.length - 1 ? "disabled" : ""} title="Xuống dưới">↓</button>
      </span>
    </div>`;
  }).join("") || '<p class="muted">Chưa có nhóm hàng nào.</p>';
  el.querySelectorAll("[data-shop-cat]").forEach((cb) => (cb.onchange = async () => {
    if (!isAdminUser()) return;
    const cat = db.categories.find((x) => x.id === cb.dataset.shopCat);
    if (!cat) return;
    cat.shopVisible = cb.checked;
    await DB.put("categories", cat);
    DB.logActivity(`${cb.checked ? "Hiện" : "Ẩn"} loại hàng “${cat.name}” trên web bán hàng`, 0, "🌐");
    notify(cb.checked ? `Đã hiển thị “${cat.name}” trên web.` : `Đã ẩn “${cat.name}” khỏi web.`);
    renderShopSettings();
  }));
  const moveCat = async (id, dir) => {
    if (!isAdminUser()) return;
    const idx = cats.findIndex((c) => c.id === id);
    const j = idx + dir;
    if (idx < 0 || j < 0 || j >= cats.length) return;
    [cats[idx], cats[j]] = [cats[j], cats[idx]];
    await reorderShopItems("categories", cats);
    DB.logActivity(`Đổi vị trí loại hàng “${cats[j].name}” trên web bán hàng`, 0, "🌐");
    renderShopSettings();
  };
  el.querySelectorAll("[data-cat-up]").forEach((b) => (b.onclick = () => moveCat(b.dataset.catUp, -1)));
  el.querySelectorAll("[data-cat-down]").forEach((b) => (b.onclick = () => moveCat(b.dataset.catDown, 1)));
}


$("#onlineRefreshBtn").addEventListener("click", () => renderOnlineOrders(true));
// Ô chọn thời gian tab Đơn online (chung 5 lựa chọn với tab Tổng quan /
// Đơn hàng, mặc định Hôm nay): đổi thì lọc lại danh sách; "Ngày tùy chọn"
// thì hiện ô chọn ngày.
$("#onlinePeriodSelect").addEventListener("change", (e) => {
  onlineDateFilter = e.target.value;
  $("#onlinePeriodDate").hidden = onlineDateFilter !== "custom";
  renderOnlineOrders();
});
$("#onlinePeriodDate").addEventListener("change", () => renderOnlineOrders());
// Thử chuông báo đơn mới (hướng dẫn nhân viên): bấm là phát ngay vì đây
// là thao tác của người dùng nên AudioContext được phép phát tiếng.
$("#onlineTestBellBtn").addEventListener("click", () => { playNewOrderSound(); notify("Đã phát thử chuông báo đơn mới."); });
// Cửa sổ hóa đơn: mode "view" chỉ xem + Lưu + In lại (gửi khách / in lại);
// mode "edit" (chỉ quản trị viên) thêm đổi phương thức + hủy/trả hàng.
function openOrderDetail(o, mode = "view") {
  const s = orderStats(o);
  const staff = isStaffUser();
  const edit = mode === "edit" && isAdminUser();
  const card = openModal(`<div class="od-title"><h3>Hóa đơn ${esc(o.code)}</h3><button type="button" class="od-x" title="Đóng">✕</button></div>
    <p class="muted">${dLabel(o.date)} · ${esc(o.customerName || "Khách lẻ")} · ${payLabelOrder(o)} · ${o.status === "completed" ? "Hoàn thành" : o.status === "returned" ? "Đã trả hàng" : "Đã hủy"}</p>
    <div class="od-items">
      <div class="od-head"><span>Sản phẩm</span><span class="num">SL</span><span class="num">Đơn giá</span><span class="num">Thành tiền</span></div>
    ${o.items.map((it) => `<div class="od-item"><div class="od-name">${esc(it.name)}${it.lots && it.lots.length ? `<br><span class="psub">${it.lots.map((l) => `Lô ${esc(l.lotCode)}${l.lotExpiry ? ` · HSD ${fmtHSD(l.lotExpiry)}` : ""} × ${fmtQty(l.qty)}`).join("; ")}</span>` : (it.lotCode ? `<br><span class="psub">Lô ${esc(it.lotCode)}${it.lotExpiry ? ` · HSD ${fmtHSD(it.lotExpiry)}` : ""}</span>` : "")}${it.discount ? `<br><span class="psub">Giảm ${fmt(it.discount)}đ</span>` : ""}${it.isBundle && (it.components || []).length ? `<br>${it.components.map((c) => `<span class="psub">↳ ${esc(c.name)} — ${fmtQty(c.qty)} ${esc(c.unit)}</span>`).join("<br>")}` : ""}</div><span class="num">${it.qty} ${esc(it.unit)}</span><span class="num">${fmt(it.price)}</span><span class="num">${fmt(it.price * it.qty - (it.discount || 0))}</span></div>`).join("")}
    </div>
    <div class="pos-summary" style="margin-top:12px">
      <div class="row"><span>Giảm giá hóa đơn</span><span>−${fmt(o.discountValue || 0)}đ</span></div>
      <div class="row"><span>Thu khác (ship)</span><span>${fmt(o.shipping || 0)}đ</span></div>
      <div class="row total"><span>Tổng tiền</span><span>${fmt(s.revenue)}đ</span></div>
    </div>
    ${edit && o.status === "completed" && isAdminUser() ? `<div style="margin-top:12px;padding:10px;border:1px solid var(--line);border-radius:8px">
      <label style="font-weight:700">Đổi phương thức thanh toán <span class="muted" style="font-weight:400">(chỉ quản trị viên — sửa khi nhân viên chọn nhầm)</span></label>
      <div style="display:flex;gap:8px;margin-top:6px">
        <select id="odPaySel" style="flex:1;min-width:0">
          <option value="cash" ${o.payment === "cash" ? "selected" : ""}>Tiền mặt</option>
          <option value="transfer" ${o.payment === "transfer" ? "selected" : ""}>Chuyển khoản</option>
          <option value="debt" ${o.payment === "debt" ? "selected" : ""}>Ghi nợ</option>
          <option value="cod" ${o.payment === "cod" ? "selected" : ""}>COD</option>
        </select>
        <select id="odCodMethod" style="flex:1;min-width:0;${o.payment === "cod" ? "" : "display:none"}">
          <option value="cash" ${o.codMethod !== "transfer" ? "selected" : ""}>Shipper trả tiền mặt</option>
          <option value="transfer" ${o.codMethod === "transfer" ? "selected" : ""}>Shipper trả chuyển khoản</option>
        </select>
        <button class="btn btn-outline" id="odPayChange" type="button" style="white-space:nowrap">Đổi thanh toán</button>
      </div>
      <p class="muted" style="margin:6px 0 0">Sổ quỹ và công nợ khách hàng sẽ cập nhật theo phương thức mới.</p>
    </div>` : ""}
    <div class="modal-actions">
      ${edit ? `<button class="btn btn-outline" id="odClose" type="button">Đóng</button>` : ""}
      ${edit ? "" : `<button class="btn btn-primary" id="odSave" type="button">💾 Lưu ảnh</button>`}
      ${edit ? "" : `<button class="btn btn-outline" id="odPrint" type="button">🖨️ In lại</button>`}
      ${edit && o.status === "completed" && !staff ? `<button class="btn btn-danger" id="odReturn" type="button">Hủy / Trả hàng</button>` : ""}
    </div>`, true);
  const xBtn = card.querySelector(".od-x");
  if (xBtn) xBtn.onclick = () => closeModal();
  const saveBtn = $("#odSave", card);
  if (saveBtn) saveBtn.onclick = () => downloadReceiptImage(o);
  const printBtn = $("#odPrint", card);
  if (printBtn) printBtn.onclick = () => { printOrder(o); };
  const closeBtn = $("#odClose", card);
  if (closeBtn) closeBtn.onclick = () => closeModal();
  const retBtn = $("#odReturn", card);
  if (retBtn) retBtn.onclick = async () => {
    if (await confirmBox("Hủy / Trả hàng", `Hủy hóa đơn ${o.code} và trả lại hàng vào kho?`)) {
      await returnOrder(o); closeModal(); renderOrders();
    }
  };
  const paySel = $("#odPaySel", card);
  const codMethodSel = $("#odCodMethod", card);
  if (paySel && codMethodSel) paySel.addEventListener("change", () => { codMethodSel.style.display = paySel.value === "cod" ? "" : "none"; });
  const payChangeBtn = $("#odPayChange", card);
  if (payChangeBtn) payChangeBtn.onclick = async () => {
    const newPay = $("#odPaySel", card).value;
    const newCodMethod = newPay === "cod" ? ($("#odCodMethod", card) ? $("#odCodMethod", card).value : "cash") : null;
    if (newPay === o.payment && !(newPay === "cod" && newCodMethod !== (o.codMethod || "cash"))) { notify("Phương thức thanh toán không đổi."); return; }
    if (newPay === "debt" && !o.customerId) { notify("Đơn khách lẻ không thể đổi sang Ghi nợ."); return; }
    const s2 = orderStats(o);
    const fx = [];
    if (newPay === "cash") fx.push(`két nhận ${fmt(s2.revenue)}đ tiền mặt`);
    else if (newPay === "transfer") fx.push(`ngân hàng nhận ${fmt(s2.revenue)}đ chuyển khoản`);
    else if (newPay === "cod") fx.push(newCodMethod === "transfer" ? `ngân hàng nhận tiền hàng ${fmt(s2.goods)}đ (shipper giữ phí ship ${fmt(s2.ship)}đ)` : `két chỉ nhận tiền hàng ${fmt(s2.goods)}đ (shipper giữ phí ship ${fmt(s2.ship)}đ)`);
    else fx.push(`khách nợ thêm ${fmt(s2.revenue)}đ`);
    if (o.payment === "debt" && newPay !== "debt") fx.push(`công nợ khách giảm ${fmt(s2.revenue)}đ`);
    if (o.payment !== "debt" && newPay === "debt") fx.push(`công nợ khách tăng ${fmt(s2.revenue)}đ`);
    const shipEntry = DB.get().cashEntries.find((x) => x.orderId === o.id && x.category === "Chi hộ phí ship");
    if (newPay === "cod" && shipEntry) fx.push(`xóa phiếu chi hộ phí ship ${fmt(s2.ship)}đ`);
    if (o.payment === "cod" && newPay !== "cod" && s2.ship > 0 && !shipEntry) fx.push(`tạo phiếu chi hộ phí ship ${fmt(s2.ship)}đ`);
    const newLabel = newPay === "cod" && newCodMethod === "transfer" ? "COD (Chuyển khoản)" : payLabel(newPay);
    if (await confirmBox("Đổi phương thức thanh toán", `Đổi thanh toán hóa đơn ${o.code} từ ${payLabelOrder(o)} sang ${newLabel}? Sổ quỹ và công nợ sẽ cập nhật: ${fx.join("; ")}.`, "Đổi thanh toán", "btn-primary")) {
      await changeOrderPayment(o, newPay, newCodMethod);
      closeModal(); renderOrders(); renderCashbook();
      notify(`Đã đổi thanh toán hóa đơn ${o.code} sang ${newLabel}. Sổ quỹ và công nợ đã cập nhật.`);
    }
  };
}
function openOrderView(o) { openOrderDetail(o, "view"); }
function openOrderEdit(o) { openOrderDetail(o, "edit"); }
// Lưu hóa đơn thành ảnh PNG về máy (gửi khách qua Zalo, nhất là khách mua
// online): chụp đúng mẫu in 80mm (buildReceiptHTML) nên giỏ quà trái cây
// chỉ hiện tên, không hiện các thành phần bên trong — giống hệt hóa đơn in.
async function downloadReceiptImage(o) {
  if (typeof html2canvas === "undefined") { notify("Chưa tải được thư viện chụp ảnh, thử lại sau."); return; }
  const wrap = document.createElement("div");
  wrap.style.cssText = "position:fixed;left:-9999px;top:0;background:#fff;";
  wrap.innerHTML = buildReceiptHTML(o);
  document.body.appendChild(wrap);
  try {
    const canvas = await html2canvas(wrap, { scale: 2, backgroundColor: "#ffffff" });
    const blob = await new Promise((res) => canvas.toBlob(res, "image/png"));
    if (blob) {
      downloadBlob(blob, `Hoa-don-${o.code}.png`);
      notify(`Đã lưu ảnh hóa đơn ${o.code} (file Hoa-don-${o.code}.png).`);
    } else notify("Không lưu được ảnh hóa đơn, thử lại.");
  } catch (e) { notify("Không lưu được ảnh hóa đơn, thử lại."); }
  wrap.remove();
}
/* Hoàn tác ảnh hưởng của 1 đơn đã hoàn thành: trả kho + hoàn tiền/nợ. */
async function reverseOrderEffects(o) {
  const db = DB.get();
  for (const it of o.items) {
    const p = db.products.find((x) => x.id === it.productId);
    if (!p) continue;
    if (it.isBundle && (it.components || []).length) {
      // Giỏ combo: giỏ không có tồn riêng, hoàn lại kho từng thành phần.
      for (const c of it.components) {
        const cp = db.products.find((x) => x.id === c.productId);
        if (cp) { DB.restoreToLot(cp, null, (c.qty || 0) * it.qty); await DB.put("products", cp); }
      }
    } else {
      // Hoàn về đúng từng lô đã bán (đơn mới ghi mảng lots); đơn cũ chỉ
      // ghi 1 lô (lotId) thì hoàn về lô đó; đơn rất cũ không ghi lô thì
      // hoàn về lô hết hạn sớm nhất để tổng tồn các lô luôn khớp.
      if (it.lots && it.lots.length) {
        for (const l of it.lots) DB.restoreToLot(p, l.lotId || null, l.qty);
      } else {
        DB.restoreToLot(p, it.lotId || null, it.qty);
      }
      await DB.put("products", p);
    }
  }
  const s = orderStats(o);
  // Xóa phiếu "Chi hộ phí ship" gắn theo đơn (nếu có) để khi hủy/trả đơn
  // không bị trừ két 2 lần phí ship.
  const shipEntries = db.cashEntries.filter((x) => x.orderId === o.id && x.category === "Chi hộ phí ship");
  for (const se of shipEntries) await DB.remove("cashEntries", se.id);
  // Trừ lại tổng mua của khách hàng (áp dụng cho mọi hình thức thanh toán).
  const cust = o.customerId ? db.customers.find((x) => x.id === o.customerId) : null;
  if (cust) cust.totalBought = Math.max(0, (cust.totalBought || 0) - s.revenue);
  if (o.payment === "cod") {
    // COD: shipper đã ứng tiền hàng và giữ phí ship — hủy/trả thì chỉ
    // hoàn tiền hàng (khách không nhận hàng thì tiền về tay shipper,
    // khách trả lại hàng thì tiền về tay khách; số tiền hoàn đúng bằng
    // số tiền hàng đã nhận nên két luôn khớp). Shipper ứng bằng chuyển
    // khoản thì hoàn từ ngân hàng, ứng tiền mặt thì hoàn từ két.
    const rm = o.codMethod === "transfer" ? "transfer" : "cash";
    await DB.put("cashEntries", { id: DB.uid("pc"), code: "PC" + Date.now().toString().slice(-6), date: todayStr(), time: new Date().toISOString(), type: "out", category: "Hoàn tiền trả hàng", method: rm, amount: s.goods, person: o.customerName || "Khách lẻ", note: `Hoàn tiền hàng ${o.code} (COD${rm === "transfer" ? " - Chuyển khoản" : ""})`, orderId: o.id });
  } else if (o.payment === "cash" || o.payment === "transfer") {
    // Phiếu hoàn tiền mang đúng hình thức của đơn (v118 bản chính): đơn
    // chuyển khoản hoàn bằng chuyển khoản, không được tính là tiền mặt.
    // Thiếu method thì entryMethod mặc định là "cash" nên két bị trừ oan
    // (đơn HD261205016).
    await DB.put("cashEntries", { id: DB.uid("pc"), code: "PC" + Date.now().toString().slice(-6), date: todayStr(), time: new Date().toISOString(), type: "out", category: "Hoàn tiền trả hàng", method: o.payment, amount: s.revenue, person: o.customerName || "Khách lẻ", note: `Hoàn tiền hóa đơn ${o.code}`, orderId: o.id });
  } else if (o.payment === "debt" && cust) {
    const curDebt = cust.debt || 0;
    if (curDebt >= s.revenue) {
      cust.debt = curDebt - s.revenue;
    } else {
      // Khách đã trả bớt (hoặc trả hết) nợ trước khi trả hàng: trừ hết nợ
      // hiện tại và tạo phiếu chi hoàn lại phần tiền chênh lệch cho khách.
      const refundExcess = s.revenue - curDebt;
      cust.debt = 0;
      if (refundExcess > 0) {
        await DB.put("cashEntries", {
          id: DB.uid("pc"), code: "PC" + Date.now().toString().slice(-6),
          date: todayStr(), time: new Date().toISOString(),
          type: "out", category: "Chi khác", method: "cash",
          amount: refundExcess, person: o.customerName || "Khách lẻ",
          note: `Hoàn tiền chênh lệch trả hàng đơn nợ ${o.code}`, orderId: o.id,
        });
      }
    }
  }
  if (cust) await DB.put("customers", cust);
}
/* Đổi phương thức thanh toán của 1 đơn đã hoàn thành (chỉ quản trị viên,
   sửa khi nhân viên chọn nhầm): đảo ngược ảnh hưởng của phương thức cũ
   rồi áp dụng phương thức mới — Sổ quỹ và công nợ cập nhật theo.
   - Phiếu "Bán hàng"/"Bán hàng ghi nợ" của đơn được xóa rồi tạo lại theo
     phương thức mới (tiền mặt/chuyển khoản nhận đủ tổng; COD chỉ nhận
     tiền hàng; ghi nợ thì ghi nợ khách). Doanh thu bán hàng trong Sổ quỹ
     tính từ đơn nên tự cập nhật theo phương thức mới.
   - Công nợ: nợ -> không nợ thì trừ nợ; không nợ -> nợ thì cộng nợ.
   - Chi hộ phí ship: sang COD thì xóa phiếu chi hộ (shipper giữ phí
     ship); từ COD sang phương thức khác mà có ship thì tạo phiếu chi hộ
     (cửa hàng trả shipper). */
async function changeOrderPayment(o, newPay, codMethod) {
  if (!isAdminUser()) { notify("Chỉ quản trị viên mới được đổi phương thức thanh toán."); return; }
  const db = DB.get();
  const s = orderStats(o);
  const oldPay = o.payment;
  const oldLabel = payLabelOrder(o);
  // Chặn đổi đơn Khách lẻ sang Ghi nợ (không có khách để ghi công nợ).
  if (newPay === "debt" && !o.customerId) { notify("Đơn khách lẻ không thể đổi sang Ghi nợ."); return; }
  // Cùng phương thức thì không đổi, trừ khi vẫn là COD mà đổi cách shipper
  // trả (tiền mặt ↔ chuyển khoản) — khi đó vẫn phải ghi lại phiếu bán hàng.
  if (oldPay === newPay && !(newPay === "cod" && (codMethod || "cash") !== (o.codMethod || "cash"))) return;
  // Giữ nguyên ngày gốc của hóa đơn khi tạo lại phiếu sổ quỹ để không lệch quỹ giữa các ngày.
  const entryDate = o.date || todayStr();
  const oldSales = db.cashEntries.filter((x) => x.orderId === o.id && (x.category === "Bán hàng" || x.category === "Bán hàng ghi nợ"));
  for (const e of oldSales) await DB.remove("cashEntries", e.id);
  if (o.customerId) {
    const c = db.customers.find((x) => x.id === o.customerId);
    if (c) {
      if (oldPay === "debt" && newPay !== "debt") { c.debt = Math.max(0, (c.debt || 0) - s.revenue); await DB.put("customers", c); }
      else if (oldPay !== "debt" && newPay === "debt") { c.debt = (c.debt || 0) + s.revenue; await DB.put("customers", c); }
    }
  }
  const shipEntries = db.cashEntries.filter((x) => x.orderId === o.id && x.category === "Chi hộ phí ship");
  if (newPay === "cod") {
    for (const e of shipEntries) await DB.remove("cashEntries", e.id);
  } else if (oldPay === "cod" && s.ship > 0 && !shipEntries.length) {
    await DB.put("cashEntries", { id: DB.uid("pc"), code: "PC" + Date.now().toString().slice(-6), date: entryDate, time: new Date().toISOString(), type: "out", category: "Chi hộ phí ship", method: "cash", amount: s.ship, person: "Shipper", note: `Chi hộ phí ship ${o.code}`, orderId: o.id });
  }
  const cashCode = "PT" + Date.now().toString().slice(-6);
  if (newPay === "cash") {
    await DB.put("cashEntries", { id: DB.uid("pt"), code: cashCode, date: entryDate, time: new Date().toISOString(), type: "in", category: "Bán hàng", method: "cash", amount: s.revenue, person: o.customerName, note: `Bán hàng ${o.code}`, orderId: o.id });
  } else if (newPay === "transfer") {
    await DB.put("cashEntries", { id: DB.uid("pt"), code: cashCode, date: entryDate, time: new Date().toISOString(), type: "in", category: "Bán hàng", method: "transfer", amount: s.revenue, person: o.customerName, note: `Bán hàng ${o.code} (Chuyển khoản)`, orderId: o.id });
  } else if (newPay === "cod") {
    // Đổi sang COD: shipper trả tiền hàng bằng tiền mặt (vào két) hay chuyển
    // khoản (vào ngân hàng) thì ghi đúng chỗ đó.
    const cm = codMethod === "transfer" ? "transfer" : "cash";
    o.codMethod = cm;
    await DB.put("cashEntries", { id: DB.uid("pt"), code: cashCode, date: entryDate, time: new Date().toISOString(), type: "in", category: "Bán hàng", method: cm, amount: s.goods, person: o.customerName, note: `Bán hàng ${o.code} (COD${cm === "transfer" ? " - Chuyển khoản" : ""})`, orderId: o.id });
  } else if (newPay === "debt") {
    await DB.put("cashEntries", { id: DB.uid("pt"), code: cashCode, date: entryDate, time: new Date().toISOString(), type: "in", category: "Bán hàng ghi nợ", method: "debt", amount: s.revenue, person: o.customerName, note: `Bán hàng ${o.code} (Ghi nợ)`, orderId: o.id });
  }
  o.payment = newPay;
  if (newPay !== "cod") o.codMethod = null;
  await DB.put("orders", o);
  DB.logActivity(`Đổi thanh toán hóa đơn ${o.code}: ${oldLabel} → ${payLabelOrder(o)}`, s.revenue, "💳");
}
async function returnOrder(o) {
  if (!isAdminUser()) { notify("Chỉ quản trị viên mới được hủy / trả hàng."); return; }
  await reverseOrderEffects(o);
  o.status = "returned";
  await DB.put("orders", o);
  DB.logActivity(`Trả hàng hóa đơn ${o.code}`, orderStats(o).revenue, "↩️");
}

/* ---------- ĐƠN ĐẶT HÀNG (khách đặt trước, giao theo ngày hẹn) ---------- */
// Đơn đặt trước nằm ở collection "preOrders" trong DB (xem COLS ở db.js):
// ngày giao lưu thành trường riêng deliveryDate (ISO "YYYY-MM-DD") — đây
// là chỗ đầu tiên trong KOMATI có ngày giao thật, không còn ghi ngày giao
// vào ô ghi chú tự do như trước. Trạng thái: "chưa giao" / "đã giao" /
// "đã hủy". Nhắc trước ngày giao bằng thông báo đẩy là bước sau (mở rộng
// hàm checkNewOrders) — bản dev không có thông báo đẩy nên tab này chỉ
// tô sáng đơn giao hôm nay / ngày mai trong app.
let preCalYear = new Date().getFullYear();
let preCalMonth = new Date().getMonth(); // 0-11
// Tháng đang chọn ("YYYY-MM") — ô chọn tháng, lịch và danh sách đơn
// đều dùng chung 1 tháng này, đổi chỗ nào thì 2 chỗ kia đổi theo.
function preMonthStr() { return `${preCalYear}-${String(preCalMonth + 1).padStart(2, "0")}`; }
let preSelectedDay = null; // ISO "YYYY-MM-DD" — ngày đang bấm xem trên lịch
let preFormItems = []; // món trong form Thêm đơn mới: {productId, code, name, qty, price, unit}
function preOrdersAll() {
  const list = (DB.get().preOrders || []).slice();
  list.sort((a, b) => String(a.deliveryDate || "").localeCompare(String(b.deliveryDate || "")) || String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  return list;
}
function preOrderTotal(o) {
  return (o.items || []).reduce((s, it) => s + Math.round((Number(it.price) || 0) * (Number(it.qty) || 0)), 0);
}
function preStatusBadge(s) {
  return s === "đã giao" ? `<span class="badge badge-green">Đã giao</span>`
    : s === "đã hủy" ? `<span class="badge badge-red">Đã hủy</span>`
    : `<span class="badge badge-amber">Chưa giao</span>`;
}
// Nhãn nhắc giao: chỉ cho đơn chưa giao. Quá hạn = ngày giao đã qua.
function preDueBadge(o) {
  if (o.status !== "chưa giao" || !o.deliveryDate) return "";
  const t = todayStr();
  if (o.deliveryDate < t) return ` <span class="badge badge-red">Quá hạn giao</span>`;
  if (o.deliveryDate === t) return ` <span class="badge badge-red">Giao hôm nay</span>`;
  const tm = new Date(); tm.setDate(tm.getDate() + 1);
  if (o.deliveryDate === dstr(tm)) return ` <span class="badge badge-amber">Giao ngày mai</span>`;
  return "";
}
function preOrderRowHTML(o) {
  const total = preOrderTotal(o);
  const dep = Number(o.deposit) || 0;
  const itemsTxt = (o.items || []).map((it) => `${esc(it.name)} × ${DB.roundQty(it.qty)} ${esc(it.unit || "")}`).join(", ");
  const staff = isStaffUser();
  return `<tr>
    <td><b>${esc(o.customerName)}</b>${o.phone ? `<br><span class="muted">${esc(o.phone)}</span>` : ""}</td>
    <td><span class="pre-date-full">${o.deliveryDate ? dLabel(o.deliveryDate) : "—"}${o.deliveryTime ? ` ${esc(o.deliveryTime)}` : ""}</span><span class="pre-date-short">${o.deliveryDate ? dLabel(o.deliveryDate) : "—"}</span>${preDueBadge(o)}</td>
    <td>${itemsTxt || "—"}</td>
    <td class="num po-money">${fmt(total)}đ</td>
    <td class="num po-money">${fmt(dep)}đ</td>
    <td class="num po-money">${fmt(Math.max(0, total - dep))}đ</td>
    <td>${preStatusBadge(o.status)}</td>
    <td><button class="link-btn" data-act="view" data-id="${o.id}" type="button">Xem</button>
    ${o.status === "chưa giao" ? `<button class="link-btn po-act-done" data-act="done" data-id="${o.id}" type="button">Đã giao</button>
    <button class="link-btn po-act-cancel" data-act="cancel" data-id="${o.id}" type="button" style="color:var(--red)">Hủy</button>` : ""}
    ${!staff ? `<button class="link-btn" data-act="del" data-id="${o.id}" type="button" style="color:var(--red)">Xóa</button>` : ""}</td></tr>`;
}
function renderPreOrders() {
  const all = preOrdersAll();
  const ym = preMonthStr();
  // Danh sách + lịch đều theo THÁNG đang chọn (lọc theo NGÀY GIAO).
  const inMonthList = all.filter((o) => o.deliveryDate && o.deliveryDate.slice(0, 7) === ym);
  // Ngày đang bấm xem trên lịch mà không còn trong tháng đang chọn thì bỏ chọn.
  if (preSelectedDay && preSelectedDay.slice(0, 7) !== ym) preSelectedDay = null;
  const ms = $("#preMonthSelect");
  if (ms && ms.value !== ym) ms.value = ym;
  $("#preListLabel").textContent = `Tháng ${preCalMonth + 1}/${preCalYear}`;
  const empty = !inMonthList.length;
  $("#preTbl").hidden = empty;
  $("#preEmpty").hidden = !empty;
  $("#preTable").innerHTML = inMonthList.map(preOrderRowHTML).join("");
  renderPreCalendar();
}
function renderPreCalendar() {
  const label = $("#preCalLabel");
  const el = $("#preCalendar");
  const y = preCalYear, m = preCalMonth;
  label.textContent = `Tháng ${m + 1}/${y}`;
  const first = new Date(y, m, 1);
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const startDow = (first.getDay() + 6) % 7; // T2 = 0
  const byDay = {};
  for (const o of preOrdersAll()) {
    if (!o.deliveryDate || o.status === "đã hủy") continue;
    const [oy, om, od] = o.deliveryDate.split("-").map(Number);
    if (oy === y && om === m + 1) (byDay[od] = byDay[od] || []).push(o);
  }
  const t = todayStr();
  let cells = "";
  for (let i = 0; i < startDow; i++) cells += `<div class="pre-cal-cell pre-cal-blank"></div>`;
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const list = byDay[d] || [];
    const isToday = iso === t;
    const isSel = iso === preSelectedDay;
    const hasPending = list.some((o) => o.status === "chưa giao");
    const chips = list.slice(0, 2).map((o) => `<div class="pre-cal-chip">${esc(o.customerName)}${o.status === "đã giao" ? " ✓" : ""}</div>`).join("");
    const more = list.length > 2 ? `<div class="pre-cal-chip pre-cal-more">+${list.length - 2} đơn nữa</div>` : "";
    cells += `<button type="button" class="pre-cal-cell${isToday ? " pre-cal-today" : ""}${isSel ? " pre-cal-sel" : ""}${hasPending ? " pre-cal-pending" : ""}" data-day="${iso}">
      <span class="pre-cal-num">${d}</span>${list.length ? `<span class="pre-cal-count">${list.length} đơn</span>` : ""}${chips}${more}</button>`;
  }
  el.innerHTML = `<div class="pre-cal-head"><span>T2</span><span>T3</span><span>T4</span><span>T5</span><span>T6</span><span>T7</span><span>CN</span></div>
    <div class="pre-cal-grid">${cells}</div>`;
  if (preSelectedDay) renderPreDayDetail();
}
function renderPreDayDetail() {
  const box = $("#preDayDetail");
  if (!preSelectedDay) { box.hidden = true; box.innerHTML = ""; return; }
  const list = preOrdersAll().filter((o) => o.deliveryDate === preSelectedDay);
  box.hidden = false;
  box.innerHTML = `<div class="card-head" style="margin-top:12px"><h3>Đơn giao ngày ${dLabel(preSelectedDay)}</h3>
    <button class="btn btn-ghost btn-sm" id="preDayClose" type="button">✕ Đóng</button></div>
    ${list.length ? `<table class="tbl tbl-fit"><tbody>${list.map(preOrderRowHTML).join("")}</tbody></table>`
    : `<p class="muted">Không có đơn đặt hàng nào vào ngày này.</p>`}`;
  $("#preDayClose", box).onclick = () => { preSelectedDay = null; renderPreCalendar(); };
}
function openPreOrderView(o) {
  const total = preOrderTotal(o);
  const dep = Number(o.deposit) || 0;
  const card = openModal(`<h3>Đơn đặt hàng — ${esc(o.customerName)}</h3>
    <p class="muted" style="margin:6px 0 0">Giao ngày ${o.deliveryDate ? dLabel(o.deliveryDate) : "—"}${o.deliveryTime ? " lúc " + esc(o.deliveryTime) : ""} · ${preStatusBadge(o.status)}</p>
    <table class="tbl tbl-fit" style="margin-top:10px">
      <thead><tr><th>Món hàng</th><th class="num">Số lượng</th><th class="num">Đơn giá</th><th class="num">Thành tiền</th></tr></thead>
      <tbody>${(o.items || []).map((it) => `<tr><td>${esc(it.name)}</td><td class="num">${DB.roundQty(it.qty)} ${esc(it.unit || "")}</td><td class="num">${fmt(it.price)}đ</td><td class="num">${fmt(Math.round(it.price * it.qty))}đ</td></tr>`).join("")}</tbody>
    </table>
    <div style="text-align:right;margin-top:10px;line-height:1.8">
      <div>Tổng tiền: <b>${fmt(Math.round(total))}đ</b></div>
      <div>Đã cọc: <b>${fmt(dep)}đ</b></div>
      <div>Còn lại: <b>${fmt(Math.max(0, Math.round(total) - dep))}đ</b></div>
    </div>
    ${o.phone ? `<p>📞 <a href="tel:${esc(String(o.phone).replace(/[^\d+]/g, ""))}">${esc(o.phone)}</a></p>` : ""}
    ${o.note ? `<p class="muted">Ghi chú: ${esc(o.note)}</p>` : ""}
    <p class="muted">Người thêm: ${esc(o.createdBy || "—")}${o.createdAt ? " · " + new Date(o.createdAt).toLocaleString("vi-VN") : ""}</p>
    <div class="modal-actions">
    ${o.status === "chưa giao" ? `<button class="btn btn-primary" data-act="done" data-id="${o.id}" type="button">Đã giao</button>
    <button class="btn btn-outline" data-act="cancel" data-id="${o.id}" type="button" style="color:var(--red)">Hủy đơn</button>` : ""}
    ${!isStaffUser() ? `<button class="btn btn-outline" data-act="del" data-id="${o.id}" type="button" style="color:var(--red)">Xóa</button>` : ""}
    <button class="btn btn-outline" type="button" onclick="closeModal()">Đóng</button></div>`, true);
  card.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    if (await preOrderDo(btn.dataset.act, o)) closeModal();
  });
}
// --- Form Thêm đơn mới: tìm món theo đa từ khóa (gõ không dấu vẫn ra),
// giỏ quà/combo vẫn chọn được (khác phiếu nhập kho, giỏ không bị loại).
function preSearchProducts(q) {
  if (!String(q || "").trim()) return [];
  const cats = {};
  DB.get().categories.forEach((c) => { cats[c.id] = c.name; });
  return DB.get().products.filter((p) => matchKeywords([p.name, p.code, cats[p.categoryId]], q)).slice(0, 8);
}
function preDrawItems() {
  const box = $("#preItems");
  box.innerHTML = preFormItems.map((it, i) => {
    const st = compQtyStep(it.unit);
    return `<div class="pre-item-row">
      <span class="pre-item-name">${esc(it.name)}<span class="muted"> · ${fmt(it.price)}đ/${esc(it.unit || "")}</span></span>
      <span class="pre-item-qty"><input type="number" min="${st.min}" step="${st.step}" value="${it.qty}" data-i="${i}" aria-label="Số lượng ${esc(it.name)}"><span>${esc(it.unit || "")}</span></span>
      <b class="pre-item-amt">${fmt(Math.round(it.price * it.qty))}đ</b>
      <button type="button" class="btn btn-ghost btn-sm" data-rm="${i}" style="color:var(--red)" title="Bỏ món">✕</button>
    </div>`;
  }).join("") || `<p class="muted">Gõ tên hoặc mã để thêm sản phẩm.</p>`;
  $("#preTotal").textContent = fmt(Math.round(preFormItems.reduce((s, it) => s + it.price * it.qty, 0))) + "đ";
}
$("#preItemSearch").addEventListener("input", (e) => {
  const q = e.target.value;
  const box = $("#preItemResults");
  const list = preSearchProducts(q);
  if (!list.length) { box.hidden = true; box.innerHTML = ""; return; }
  box.hidden = false;
  box.innerHTML = list.map((p) => `<button type="button" data-pid="${p.id}">${esc(p.name)} <span class="muted">· ${fmt(p.price)}đ/${esc(p.unit || "")}</span></button>`).join("");
});
$("#preItemResults").addEventListener("click", (e) => {
  const b = e.target.closest("[data-pid]");
  if (!b) return;
  const p = DB.get().products.find((x) => x.id === b.dataset.pid);
  if (!p) return;
  const step = /kg/i.test(p.unit || "") ? 0.1 : 1;
  const ex = preFormItems.find((it) => it.productId === p.id);
  if (ex) ex.qty = DB.roundQty(ex.qty + step);
  else preFormItems.push({ productId: p.id, code: p.code, name: p.name, qty: step, price: p.price, unit: p.unit });
  $("#preItemSearch").value = "";
  $("#preItemResults").hidden = true;
  preDrawItems();
});
// Ẩn kết quả tìm khi bấm ra ngoài ô tìm món.
document.addEventListener("click", (e) => {
  if (!e.target.closest(".pre-item-picker")) { const r = $("#preItemResults"); if (r) r.hidden = true; }
});
// Đổi số lượng: chỉ cập nhật thành tiền dòng đó + tạm tính, không vẽ lại
// cả danh sách (vẽ lại sẽ mất con trỏ đang gõ số).
$("#preItems").addEventListener("input", (e) => {
  const inp = e.target.closest("input[data-i]");
  if (!inp) return;
  const it = preFormItems[+inp.dataset.i];
  if (!it) return;
  it.qty = Math.max(0, parseFloat(inp.value) || 0);
  const row = inp.closest(".pre-item-row");
  const amt = row && row.querySelector(".pre-item-amt");
  if (amt) amt.textContent = fmt(Math.round(it.price * it.qty)) + "đ";
  $("#preTotal").textContent = fmt(Math.round(preFormItems.reduce((s, x) => s + x.price * x.qty, 0))) + "đ";
});
$("#preItems").addEventListener("click", (e) => {
  const rm = e.target.closest("[data-rm]");
  if (!rm) return;
  preFormItems.splice(+rm.dataset.rm, 1);
  preDrawItems();
});
$("#preDeposit").addEventListener("input", () => fmtMoneyField($("#preDeposit")));
$("#preForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("#preName").value.trim();
  const date = $("#preDate").value;
  const items = preFormItems.filter((it) => it.qty > 0).map((it) => ({ productId: it.productId, code: it.code, name: it.name, qty: DB.roundQty(it.qty), price: it.price, unit: it.unit }));
  if (!name) { notify("Nhập tên khách hàng."); $("#preName").focus(); return; }
  if (!date) { notify("Chọn ngày giao hàng."); $("#preDate").focus(); return; }
  if (!items.length) { notify("Chọn ít nhất 1 món cho đơn đặt hàng."); $("#preItemSearch").focus(); return; }
  const btn = e.target.querySelector("button[type=submit]");
  btn.disabled = true;
  try {
    const total = items.reduce((s, it) => s + it.price * it.qty, 0);
    // Giờ giao lấy từ 2 ô chọn giờ + phút (v154-dev); vẫn lưu dạng "HH:MM"
    // như cũ để lịch, danh sách và nhắc nhở không phải đổi.
    const preHour = $("#preTimeHour").value, preMin = $("#preTimeMin").value || "00";
    const rec = {
      id: DB.uid("po"),
      customerName: name,
      phone: $("#prePhone").value.trim(),
      items,
      deliveryDate: date,
      deliveryTime: preHour ? `${preHour}:${preMin}` : "",
      deposit: readMoneyField($("#preDeposit")),
      note: $("#preNote").value.trim(),
      status: "chưa giao",
      createdAt: new Date().toISOString(),
      createdBy: Auth.me() ? Auth.me().username : "",
    };
    await DB.put("preOrders", rec);
    DB.logActivity(`Đơn đặt hàng ${name} — giao ${dLabel(date)}`, Math.round(total), "📅");
    notify(`Đã lưu đơn đặt hàng của ${name} — giao ${dLabel(date)}${rec.deliveryTime ? " lúc " + rec.deliveryTime : ""}.`);
    e.target.reset();
    preFormItems = [];
    preDrawItems();
    renderPreOrders();
    preCheckReminders(); // đơn mới tạo đã nằm trong khoảng nhắc thì nhắc ngay
  } catch (err) {
    console.error("Lưu đơn đặt hàng lỗi:", err);
    notify("Lưu đơn chưa được. Kiểm tra mạng rồi thử lại.");
  } finally {
    btn.disabled = false;
  }
});
// Ô lựa chọn tháng: đổi tháng nào thì lịch + danh sách đổi theo tháng đó.
$("#preMonthSelect").addEventListener("change", (e) => {
  const v = e.target.value; // "YYYY-MM"
  if (!v) return;
  const [y, m] = v.split("-").map(Number);
  preCalYear = y; preCalMonth = m - 1;
  renderPreOrders();
});
$("#preCalPrev").addEventListener("click", () => {
  preCalMonth--;
  if (preCalMonth < 0) { preCalMonth = 11; preCalYear--; }
  renderPreOrders(); // đồng bộ ngược: ô chọn tháng + danh sách đổi theo
});
$("#preCalNext").addEventListener("click", () => {
  preCalMonth++;
  if (preCalMonth > 11) { preCalMonth = 0; preCalYear++; }
  renderPreOrders(); // đồng bộ ngược: ô chọn tháng + danh sách đổi theo
});
$("#preCalendar").addEventListener("click", (e) => {
  const cell = e.target.closest("[data-day]");
  if (!cell) return;
  preSelectedDay = cell.dataset.day;
  renderPreCalendar();
});
// Nút Xem / Đã giao / Hủy / Xóa trên cả bảng danh sách lẫn chi tiết ngày
// trên lịch (đều nằm trong #view-preOrders nên dùng chung 1 listener).
$("#view-preOrders").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const o = (DB.get().preOrders || []).find((x) => x.id === btn.dataset.id);
  if (!o) return;
  if (btn.dataset.act === "view") { openPreOrderView(o); return; }
  await preOrderDo(btn.dataset.act, o);
});
// Đánh dấu giao / hủy / xóa 1 đơn đặt hàng — dùng chung cho danh sách
// (listener ở #view-preOrders) và cửa sổ Xem chi tiết (modal): trên điện
// thoại danh sách chỉ còn Xem + Xóa nên Đã giao/Hủy nằm trong modal để
// nhân viên vẫn đánh dấu giao được trên điện thoại. Trả về true khi đã
// làm xong (modal đóng), false khi Sếp/nhân viên bấm hủy xác nhận.
async function preOrderDo(act, o) {
  if (!Auth.can("orders")) { notify("Tài khoản này không có quyền thao tác đơn đặt hàng."); return false; }
  if (act === "del" && !isAdminUser()) { notify("Chỉ quản trị viên mới được xóa đơn đặt hàng."); return false; }
  if (act === "done") {
    if (await confirmBox("Xác nhận đã giao", `Đơn đặt hàng của ${o.customerName} (giao ${dLabel(o.deliveryDate)}) đã giao xong cho khách?`, "Đã giao", "btn-primary")) {
      o.status = "đã giao";
      await DB.put("preOrders", o);
      renderPreOrders();
      preDropReminderFor(o.id);
      notify("Đã đánh dấu đơn là đã giao.");
      return true;
    }
    return false;
  }
  if (act === "cancel") {
    if (await confirmBox("Hủy đơn đặt hàng", `Hủy đơn đặt hàng của ${o.customerName} (giao ${dLabel(o.deliveryDate)})?`, "Hủy đơn", "btn-danger")) {
      o.status = "đã hủy";
      await DB.put("preOrders", o);
      renderPreOrders();
      preDropReminderFor(o.id);
      notify("Đã hủy đơn đặt hàng.");
      return true;
    }
    return false;
  }
  if (act === "del") {
    if (await confirmBox("Xóa đơn đặt hàng", `Xóa hẳn đơn đặt hàng của ${o.customerName}?`, "Xóa", "btn-danger")) {
      await DB.remove("preOrders", o.id);
      renderPreOrders();
      preDropReminderFor(o.id);
      notify("Đã xóa đơn đặt hàng.");
      return true;
    }
    return false;
  }
  return false;
}
// Mặc định: ngày giao = hôm nay, tháng xem = tháng hiện tại; vẽ khung
// món trống cho form thêm đơn.
$("#preDate").value = todayStr();
$("#preMonthSelect").value = preMonthStr();
// Ô giờ giao: 2 ô chọn — giờ 24 giờ (0–23), phút cách 10 phút
// (0, 10, 20, 30, 40, 50). Lưu vẫn dạng "HH:MM" như cũ.
(function () {
  const h = $("#preTimeHour"), m = $("#preTimeMin");
  if (!h || !m) return;
  h.innerHTML = `<option value="">Giờ</option>` + Array.from({ length: 24 }, (_, i) => { const v = String(i).padStart(2, "0"); return `<option value="${v}">${v}</option>`; }).join("");
  m.innerHTML = [0, 10, 20, 30, 40, 50].map((v) => { const s = String(v).padStart(2, "0"); return `<option value="${s}">${s}</option>`; }).join("");
  m.value = "00";
})();
preDrawItems();

/* ---------- NHẮC ĐƠN ĐẶT HÀNG TRƯỚC 1 NGÀY / 1 GIỜ (v154-dev) ---------- */
// Nhắc TRONG APP (banner + chuông), không phải thông báo đẩy: bản dev
// không có push. Đẩy FCM cho đơn sắp giao là bước sau khi lên bản chính
// (mở rộng hàm checkNewOrders quét preOrders) — xem ghi chú cuối mục.
// Cơ chế: quét mỗi 1 phút (chạy ngay khi vào app + sau mỗi lần lưu đơn).
// Đơn "chưa giao": giờ giao còn trong 24 giờ tới → nhắc 1 ngày; còn
// trong 1 giờ tới → nhắc 1 giờ (loại gấp hơn được ưu tiên). Đơn không ghi
// giờ giao thì tính giờ giao là 21:30 (giờ đóng cửa) để vẫn nhắc được.
// Quá giờ giao thì thôi (đã có nhãn quá hạn trong danh sách/lịch).
// Chuông kêu 5 giây; không ai bấm "Đã xác nhận" thì tắt chuông + ẩn
// thông báo, sau 10 giây nhắc lại, lặp đến khi có người xác nhận.
// Xác nhận lưu vào chính đơn đó (remind1dDone / remind1hDone) nên nhân
// viên bất kỳ xác nhận là dừng trên mọi máy.
const PRE_REMIND_1D_MS = 24 * 60 * 60 * 1000;
const PRE_REMIND_1H_MS = 60 * 60 * 1000;
const PRE_REMIND_RING_MS = 5000;
const PRE_REMIND_SNOOZE_MS = 10000;
let preRemindQueue = []; // [{id, kind}] — đang chờ nhắc
let preRemindCurrent = null; // {id, kind} đang hiện banner + kêu chuông
const preRemindSnoozes = new Map(); // key "id|kind" -> {item, timer}, tách snooze riêng từng đơn
let preRemindRingTimer = null; // hẹn tắt chuông sau 5 giây
let preRemindBellTimer = null; // lặp tiếng chuông trong 5 giây kêu
let preRemindTimer = null; // quét định kỳ mỗi 1 phút
let preRemindUnsub = null; // nghe preOrders thay đổi từ máy khác
function preDeliveryMs(o) {
  if (!o.deliveryDate) return NaN;
  const t = o.deliveryTime && /^\d{2}:\d{2}$/.test(o.deliveryTime) ? o.deliveryTime : "21:30";
  return new Date(`${o.deliveryDate}T${t}:00`).getTime();
}
function preRemindKind(o, now) {
  if (o.status !== "chưa giao") return null;
  const ms = preDeliveryMs(o);
  if (!ms || isNaN(ms)) return null;
  const diff = ms - now;
  if (diff <= 0) return null;
  if (diff <= PRE_REMIND_1H_MS && !o.remind1hDone) return "1h";
  if (diff <= PRE_REMIND_1D_MS && !o.remind1dDone) return "1d";
  return null;
}
function preCheckReminders() {
  const now = Date.now();
  for (const o of preOrdersAll()) {
    const kind = preRemindKind(o, now);
    if (!kind) continue;
    if (preRemindCurrent && preRemindCurrent.id === o.id && preRemindCurrent.kind === kind) continue;
    if (preRemindSnoozes.has(o.id + "|" + kind)) continue;
    if (preRemindQueue.some((q) => q.id === o.id && q.kind === kind)) continue;
    preRemindQueue.push({ id: o.id, kind });
  }
  preShowNextReminder();
}
// Một lần kêu chuông dài bao nhiêu (để lặp cho đủ 5 giây): nốt × khoảng
// cách + độ dài nốt, theo đúng kiểu chuông Quản trị đã chọn.
function preBellDurationMs() {
  const bell = ONLINE_BELLS[getOnlineBell()] || ONLINE_BELLS[ONLINE_BELL_DEFAULT];
  const gap = bell.gap || 0.35, dur = bell.dur || 0.3;
  return Math.round((bell.notes.length * gap + dur) * 1000);
}
function preStartRinging() {
  preStopRinging();
  playNewOrderSound();
  const step = Math.max(900, preBellDurationMs() + 150);
  preRemindBellTimer = setInterval(playNewOrderSound, step);
  preRemindRingTimer = setTimeout(() => preHideReminder(true), PRE_REMIND_RING_MS);
}
function preStopRinging() {
  if (preRemindBellTimer) { clearInterval(preRemindBellTimer); preRemindBellTimer = null; }
  if (preRemindRingTimer) { clearTimeout(preRemindRingTimer); preRemindRingTimer = null; }
}
function preShowNextReminder() {
  if (preRemindCurrent) return;
  let q = null;
  while (preRemindQueue.length) {
    const cand = preRemindQueue.shift();
    const o = (DB.get().preOrders || []).find((x) => x.id === cand.id);
    if (!o || o.status !== "chưa giao" || (cand.kind === "1d" && o.remind1dDone) || (cand.kind === "1h" && o.remind1hDone)) continue;
    q = cand; break;
  }
  if (!q) return;
  const o = (DB.get().preOrders || []).find((x) => x.id === q.id);
  if (!o) return;
  preRemindCurrent = q;
  const itemsTxt = (o.items || []).map((it) => `${it.name} × ${DB.roundQty(it.qty)}`).join(", ");
  $("#preRemindTitle").textContent = q.kind === "1h" ? "🔔 Nhắc đơn giao trong 1 giờ nữa" : "🔔 Nhắc đơn giao trong 24 giờ nữa";
  $("#preRemindText").textContent = `${o.customerName}${o.phone ? " · " + o.phone : ""} — ${itemsTxt || "—"} — giao ${dLabel(o.deliveryDate)}${o.deliveryTime ? " lúc " + o.deliveryTime : ""}.`;
  $("#preRemindBanner").hidden = false;
  preStartRinging();
}
// Ẩn banner. snooze=true (hết 5 giây chưa ai xác nhận): nhắc lại sau 10 giây (tách timer theo từng đơn).
function preHideReminder(snooze) {
  preStopRinging();
  const b = $("#preRemindBanner");
  if (b) b.hidden = true;
  const cur = preRemindCurrent;
  preRemindCurrent = null;
  if (!cur) { preShowNextReminder(); return; }
  if (snooze) {
    const key = cur.id + "|" + cur.kind;
    if (preRemindSnoozes.has(key)) clearTimeout(preRemindSnoozes.get(key).timer);
    const timer = setTimeout(() => {
      preRemindSnoozes.delete(key);
      preRemindQueue.unshift(cur);
      preShowNextReminder();
    }, PRE_REMIND_SNOOZE_MS);
    preRemindSnoozes.set(key, { item: cur, timer });
  }
  preShowNextReminder();
}
// Nút "Đã xác nhận": lưu vào chính đơn đó — dừng nhắc trên mọi máy.
async function preConfirmReminder() {
  const cur = preRemindCurrent;
  if (!cur) return;
  preStopRinging();
  const key = cur.id + "|" + cur.kind;
  if (preRemindSnoozes.has(key)) { clearTimeout(preRemindSnoozes.get(key).timer); preRemindSnoozes.delete(key); }
  const b = $("#preRemindBanner");
  if (b) b.hidden = true;
  preRemindCurrent = null;
  const o = (DB.get().preOrders || []).find((x) => x.id === cur.id);
  if (o) {
    if (cur.kind === "1h") { o.remind1hDone = true; o.remind1dDone = true; } // đã nhắc 1 giờ thì khỏi nhắc 1 ngày nữa
    else o.remind1dDone = true;
    try { await DB.put("preOrders", o); } catch (e) { console.warn("Lưu xác nhận nhắc đơn chưa được:", e); }
  }
  renderPreOrders();
  preShowNextReminder();
}
$("#preRemindConfirm").addEventListener("click", preConfirmReminder);
// Đơn vừa giao/hủy/xóa thì thôi nhắc nó nữa (kể cả khi đang kêu).
function preDropReminderFor(id) {
  preRemindQueue = preRemindQueue.filter((q) => q.id !== id);
  for (const [k, v] of [...preRemindSnoozes.entries()]) {
    if (v.item.id === id) { clearTimeout(v.timer); preRemindSnoozes.delete(k); }
  }
  if (preRemindCurrent && preRemindCurrent.id === id) {
    preStopRinging();
    const b = $("#preRemindBanner");
    if (b) b.hidden = true;
    preRemindCurrent = null;
    preShowNextReminder();
  }
}
// Nghe đơn đặt hàng thay đổi từ máy khác (nhân viên khác thêm đơn / xác
// nhận nhắc): chỉ cập nhật riêng collection preOrders trong bộ nhớ rồi
// quét nhắc lại — không tải lại toàn bộ dữ liệu như DB.reload().
function startPreOrderListener() {
  if (!DB.isFirebase() || preRemindUnsub) return;
  try {
    // Giới hạn 100 đơn đặt hàng gần nhất theo ngày giao thay vì nghe toàn bộ lịch sử.
    const q = firebase.firestore().collection("preOrders").orderBy("deliveryDate", "desc").limit(100);
    let seeded = false, lastSig = "";
    preRemindUnsub = q.onSnapshot((snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const sig = list.map((o) => `${o.id}:${o.status}:${o.remind1dDone ? 1 : 0}:${o.remind1hDone ? 1 : 0}`).join("|");
      DB.get().preOrders = list;
      if (!seeded) {
        seeded = true;
        lastSig = sig;
        if (currentView === "preOrders") renderPreOrders();
        preCheckReminders();
        return;
      }
      if (sig === lastSig) return;
      lastSig = sig;
      if (currentView === "preOrders") renderPreOrders();
      preCheckReminders();
    }, (err) => {
      console.warn("Nghe đơn đặt hàng mới chưa được:", err);
      const prevUnsub = preRemindUnsub;
      preRemindUnsub = null;
      try { if (typeof prevUnsub === "function") prevUnsub(); } catch (_) {}
    });
  } catch (e) { console.warn("Nghe đơn đặt hàng mới chưa được:", e); }
}
function startPreOrderReminders() {
  if (preRemindTimer) return;
  startPreOrderListener();
  preCheckReminders(); // quét ngay khi vào app (đơn tạo lúc app chưa mở vẫn nhắc)
  preRemindTimer = setInterval(preCheckReminders, 60 * 1000);
}

/* ---------- KHÁCH HÀNG & CÔNG NỢ ---------- */
let customerSel = new Set();
// Phân trang tab Khách hàng (v46): danh sách đã lên tới hàng nghìn khách, vẽ
// hết 1 lần làm tab chậm. Chỉ vẽ 50 dòng/trang; custPageIds giữ id của trang
// đang xem để nút "chọn tất cả" chỉ chọn trang đó.
let custPage = 1;
const CUST_PAGE_SIZE = 50;
let custPageIds = [];
let custTotalPages = 1;
// Sắp xếp tab Khách hàng (v48, mặc định mua nhiều từ v139): "boughtDesc"
// mua nhiều lên đầu, "all" giữ đúng thứ tự mã như lúc nhập, "debtDesc"
// nợ nhiều lên đầu, "debtAsc" nợ ít lên đầu.
let custSort = "boughtDesc";
function renderCustomers() {
  const db = DB.get();
  const q = $("#customerSearch").value;
  const list = db.customers.filter((c) => matchKeywords([c.name, c.phone, c.code, c.address], q));
  if (custSort === "boughtDesc") list.sort((a, b) => (b.totalBought || 0) - (a.totalBought || 0));
  else if (custSort === "debtDesc") list.sort((a, b) => (b.debt || 0) - (a.debt || 0));
  else if (custSort === "debtAsc") list.sort((a, b) => (a.debt || 0) - (b.debt || 0));
  const totalDebt = db.customers.reduce((s, c) => s + (c.debt || 0), 0);
  $("#totalDebt").textContent = fmt(totalDebt) + "đ";
  $("#totalDebtSub").textContent = "tổng số tiền khách còn nợ cửa hàng";
  $("#debtCustomerCount").textContent = db.customers.filter((c) => (c.debt || 0) > 0).length;
  // Chỉ vẽ 1 trang (50 dòng): vẽ 4.000–6.000 dòng 1 lần là nguyên nhân tab chậm.
  custTotalPages = Math.max(1, Math.ceil(list.length / CUST_PAGE_SIZE));
  if (custPage > custTotalPages) custPage = custTotalPages;
  if (custPage < 1) custPage = 1;
  const pageList = list.slice((custPage - 1) * CUST_PAGE_SIZE, custPage * CUST_PAGE_SIZE);
  custPageIds = pageList.map((c) => c.id);
  $("#customerTable").innerHTML = pageList.map((c) => `<tr>
    <td class="cb"><input type="checkbox" class="row-check" data-id="${c.id}" ${customerSel.has(c.id) ? "checked" : ""}></td>
    <td>${esc(c.code)}</td>
    <td><span class="pname">${esc(c.name)}</span><br><span class="psub">${esc(c.address || "")}</span></td>
    <td>${esc(c.phone || "—")}</td>
    <td class="num" style="color:${(c.debt || 0) > 0 ? "var(--red)" : "inherit"};font-weight:700">${fmt(c.debt || 0)}</td>
    <td class="num">${fmt(c.totalBought || 0)}</td>
    <td style="white-space:nowrap">
      <button class="link-btn" data-act="pay" data-id="${c.id}" type="button">Trả nợ</button>
      <button class="link-btn" data-act="edit" data-id="${c.id}" type="button">Sửa</button>
      <button class="link-btn" data-act="del" data-id="${c.id}" type="button" style="color:var(--red)">Xóa</button>
    </td></tr>`).join("");
  // Hết khách (VD: tìm không thấy ai): ẩn bảng, hiện dòng báo trống căn giữa
  // màn hình — giống cách làm ở tab Đơn hàng.
  const customersEmpty = !list.length;
  $("#customersTbl").hidden = customersEmpty;
  $("#customersEmpty").hidden = !customersEmpty;
  // Thanh phân trang + trạng thái ô "chọn tất cả" theo trang đang xem.
  const pager = $("#custPager");
  pager.hidden = customersEmpty;
  pager.innerHTML = customersEmpty ? "" : `<button type="button" data-page="first" ${custPage <= 1 ? "disabled" : ""}>« Đầu</button>
    <button type="button" data-page="prev" ${custPage <= 1 ? "disabled" : ""}>‹ Trước</button>
    <span class="pager-info">Trang ${custPage} / ${custTotalPages} · ${fmt(list.length)} khách hàng</span>
    <button type="button" data-page="next" ${custPage >= custTotalPages ? "disabled" : ""}>Sau ›</button>
    <button type="button" data-page="last" ${custPage >= custTotalPages ? "disabled" : ""}>Cuối »</button>`;
  $("#checkAllCustomers").checked = pageList.length > 0 && pageList.every((c) => customerSel.has(c.id));
  updateBulkBar("customers", customerSel, "khách hàng");
}
$("#customerSearch").addEventListener("input", () => { custPage = 1; renderCustomers(); });
$("#customerSort").addEventListener("change", (e) => { custSort = e.target.value; custPage = 1; renderCustomers(); });
$("#custPager").addEventListener("click", (e) => {
  const b = e.target.closest("[data-page]");
  if (!b || b.disabled) return;
  if (b.dataset.page === "first") custPage = 1;
  if (b.dataset.page === "prev") custPage = Math.max(1, custPage - 1);
  if (b.dataset.page === "next") custPage = Math.min(custTotalPages, custPage + 1);
  if (b.dataset.page === "last") custPage = custTotalPages;
  renderCustomers();
});
$("#customerTable").addEventListener("click", async (e) => {
  const cb = e.target.closest(".row-check");
  if (cb) {
    cb.checked ? customerSel.add(cb.dataset.id) : customerSel.delete(cb.dataset.id);
    $("#checkAllCustomers").checked = custPageIds.length > 0 && custPageIds.every((id) => customerSel.has(id));
    updateBulkBar("customers", customerSel, "khách hàng"); return;
  }
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  if (!Auth.can("customers")) { notify("Tài khoản này không có quyền quản lý khách hàng."); return; }
  const c = DB.get().customers.find((x) => x.id === btn.dataset.id);
  if (!c) return;
  if (btn.dataset.act === "edit") openCustomerForm(c);
  if (btn.dataset.act === "pay") {
    // Chỉ đọc trực tiếp duy nhất 1 document của khách hàng này (1 read thay vì reload toàn DB).
    btn.disabled = true;
    const oldLabel = btn.textContent;
    btn.textContent = "⏳ Đang tải…";
    let fresh = null;
    try {
      fresh = await DB.getDoc("customers", btn.dataset.id);
      renderCustomers();
    } catch (err) {
      // Mất mạng: vẫn mở phiếu với số liệu hiện có.
    }
    fresh = fresh || DB.get().customers.find((x) => x.id === btn.dataset.id);
    btn.disabled = false;
    btn.textContent = oldLabel;
    if (fresh) openDebtPayment(fresh);
    return;
  }
  if (btn.dataset.act === "del") {
    if (!isAdminUser()) { notify("Chỉ quản trị viên mới được xóa khách hàng."); return; }
    if ((c.debt || 0) > 0 && !(await confirmBox("Khách còn nợ", `${c.name} đang nợ ${fmt(c.debt)}đ. Xóa khách sẽ mất luôn khoản nợ này. Vẫn xóa?`))) return;
    if ((c.debt || 0) <= 0 && !(await confirmBox("Xóa khách hàng", `Xóa "${c.name}"?`))) return;
    await DB.remove("customers", c.id); customerSel.delete(c.id); renderCustomers();
  }
});
$("#checkAllCustomers").addEventListener("change", (e) => {
  // Chỉ chọn/bỏ chọn trang đang xem (trước đây chọn hết cả danh sách đã lọc,
  // với hàng nghìn khách thì 1 cú tick là chọn sạch).
  if (e.target.checked) custPageIds.forEach((id) => customerSel.add(id));
  else custPageIds.forEach((id) => customerSel.delete(id));
  renderCustomers();
});
$("#bulkDeleteCustomers").addEventListener("click", async () => {
  if (!isAdminUser()) { notify("Chỉ quản trị viên mới được xóa khách hàng."); return; }
  if (!customerSel.size) return;
  if (await confirmBox("Xóa khách hàng", `Xóa ${customerSel.size} khách hàng đã chọn? Các khoản nợ của họ cũng sẽ bị xóa theo.`)) {
    for (const id of [...customerSel]) await DB.remove("customers", id);
    customerSel.clear(); renderCustomers();
  }
});
function openCustomerForm(c) {
  if (!Auth.can("customers")) { notify("Tài khoản này không có quyền quản lý khách hàng."); return; }
  const card = openModal(`<h3>${c ? "Sửa khách hàng" : "Thêm khách hàng mới"}</h3>
    <form id="customerForm">
      <label>Tên khách hàng<input name="name" type="text" required value="${esc(c?.name || "")}"></label>
      <div class="form-row">
        <label>Số điện thoại<input name="phone" type="tel" value="${esc(c?.phone || "")}"></label>
        <label>Mã khách hàng<input name="code" type="text" value="${esc(c?.code || "")}" placeholder="Để trống để tự sinh"></label>
      </div>
      <label>Địa chỉ<input name="address" type="text" value="${esc(c?.address || "")}"></label>
      <label>Ghi chú<textarea name="note" rows="2">${esc(c?.note || "")}</textarea></label>
      <div id="cuDupWarn"></div>
      <div class="modal-actions"><button type="button" class="btn btn-outline" id="cuCancel">Hủy</button>
      <button type="submit" class="btn btn-primary">Lưu khách hàng</button></div>
    </form>`);
  $("#cuCancel", card).onclick = () => closeModal();
  // Cảnh báo trùng SĐT với khách đã lưu — hiện khách cũ ra để khỏi tạo trùng.
  const phoneInput = card.querySelector('[name="phone"]');
  const showPhoneDup = () => {
    const dup = findCustomerByPhone(DB.get(), phoneInput.value);
    const other = dup && dup.id !== c?.id ? dup : null;
    $("#cuDupWarn", card).innerHTML = other ? `<div class="alert alert-warn">SĐT này đã có khách hàng: <b>${esc(other.name)}</b>${other.phone ? " — " + esc(other.phone) : ""}${(other.debt || 0) > 0 ? ` · đang nợ ${fmt(other.debt)}đ` : ""}.<br>Mở khách đã lưu thay vì tạo mới.</div>
    <div style="margin-top:8px"><button type="button" class="btn btn-outline" id="cuOpenDup">Mở khách này</button></div>` : "";
    const b = $("#cuOpenDup", card);
    if (b) b.onclick = () => { closeModal(); openCustomerForm(other); };
  };
  phoneInput.addEventListener("change", showPhoneDup);
  $("#customerForm", card).onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const db = DB.get();
    const dup = findCustomerByPhone(db, fd.get("phone"));
    if (dup && dup.id !== c?.id) { showPhoneDup(); notify("Số điện thoại này đã có khách hàng. Mở khách đã lưu để sửa thay vì tạo mới."); return; }
    const item = {
      id: c?.id || DB.uid("kh"),
      code: (fd.get("code") || "").trim() || nextCustomerCode(db),
      name: fd.get("name").trim(), phone: fd.get("phone").trim(),
      address: fd.get("address").trim(), note: fd.get("note").trim(),
      debt: c?.debt || 0, totalBought: c?.totalBought || 0,
    };
    await DB.put("customers", item);
    closeModal(); renderCustomers();
  };
}
$("#addCustomerBtn").addEventListener("click", () => openCustomerForm(null));
function openDebtPayment(c) {
  if (!Auth.can("customers")) { notify("Tài khoản này không có quyền thu nợ khách hàng."); return; }
  const card = openModal(`<h3>Phiếu thu trả nợ — ${esc(c.name)}</h3>
    <p class="muted">Công nợ hiện tại: <b style="color:var(--red)">${fmt(c.debt || 0)}đ</b></p>
    <form id="debtForm">
      <label>Số tiền khách trả<input name="amount" type="text" inputmode="numeric" required value="${fmt(c.debt || 0)}"></label>
      <label>Hình thức
        <select name="method">
          <option value="cash">Tiền mặt</option>
          <option value="transfer">Chuyển khoản</option>
        </select>
      </label>
      <label>Ngày trả<input name="date" type="date" value="${todayStr()}"></label>
      <label>Ghi chú<input name="note" type="text" placeholder="VD: Trả nợ tiền hàng tháng 11"></label>
      <p class="muted">Phiếu này sẽ đồng thời ghi vào Sổ quỹ (mục thu).</p>
      <div class="modal-actions"><button type="button" class="btn btn-outline" id="dbCancel">Hủy</button>
      <button type="submit" class="btn btn-primary">Tạo phiếu thu</button></div>
    </form>`);
  $("#dbCancel", card).onclick = () => closeModal();
  card.querySelector('[name="amount"]').addEventListener("input", (e) => fmtMoneyField(e.target));
  let debtSaving = false;
  $("#debtForm", card).onsubmit = async (e) => {
    e.preventDefault();
    if (debtSaving) return;
    const fd = new FormData(e.target);
    const amount = readMoneyField(card.querySelector('[name="amount"]'));
    if (amount <= 0) { notify("Số tiền trả không hợp lệ."); return; }
    debtSaving = true;
    const saveBtn = card.querySelector('#debtForm button[type="submit"]');
    const cancelBtn = $("#dbCancel", card);
    const oldText = saveBtn ? saveBtn.textContent : "";
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = "Đang lưu…"; }
    if (cancelBtn) cancelBtn.disabled = true;
    try {
      // Đọc trực tiếp duy nhất 1 doc của khách hàng này (1 read) để kiểm tra nợ mới nhất trước khi trừ.
      let freshC = null;
      try { freshC = await DB.getDoc("customers", c.id); } catch (_) { /* dùng cache nếu mất mạng */ }
      freshC = freshC || DB.get().customers.find((x) => x.id === c.id) || c;
      if (amount > (freshC.debt || 0)) {
        notify(`Số tiền trả (${fmt(amount)}đ) lớn hơn công nợ hiện tại (${fmt(freshC.debt || 0)}đ).`);
        return;
      }
      freshC.debt = (freshC.debt || 0) - amount;
      await DB.put("customers", freshC);
      await DB.put("cashEntries", { id: DB.uid("pt"), code: "PT" + Date.now().toString().slice(-6), date: fd.get("date") || todayStr(), time: new Date().toISOString(), type: "in", category: "Khách trả nợ", method: fd.get("method") || "cash", amount, appliedDebt: amount, person: freshC.name, note: fd.get("note") || `Thu nợ ${freshC.code}`, customerId: freshC.id });
      DB.logActivity(`${freshC.name} trả nợ`, amount, "💵");
      closeModal(); renderCustomers();
    } catch (err) {
      console.error("Tạo phiếu thu nợ thất bại:", err);
      notify(`Lưu phiếu thu chưa xong (${(err && err.message) || "lỗi không rõ"}). Kiểm tra mạng rồi thử lại.`);
    } finally {
      debtSaving = false;
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = oldText; }
      if (cancelBtn) cancelBtn.disabled = false;
    }
  };
}
// Tải file mẫu nhập khách hàng (lưu base64 trong js/template.js như file mẫu hàng hóa).
function downloadCustomerTemplateExcel() {
  try {
    const bin = atob(CUSTOMER_TEMPLATE_XLSX_B64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    downloadBlob(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "file-mau-khach-hang.xlsx");
  } catch (err) {
    notify("Không tải được file mẫu. Kiểm tra mạng rồi thử lại.");
  }
}
// Tải file khách hàng: xuất TẤT CẢ khách hàng hiện tại (để sao lưu) theo đúng
// khung cột của file mẫu, cộng thêm Công nợ và Tổng mua hàng. Nhập lại file
// này thì 2 cột thêm đó được bỏ qua (chỉ nhập thông tin khách hàng).
function customerExportRows() {
  const db = DB.get();
  const rows = [["Mã khách hàng", "Tên khách hàng", "Số điện thoại", "Địa chỉ", "Ghi chú", "Công nợ", "Tổng mua hàng"]];
  for (const c of db.customers) rows.push([c.code, c.name, c.phone || "", c.address || "", c.note || "", c.debt || 0, c.totalBought || 0]);
  return rows;
}
function downloadCustomersExcel() {
  const rows = customerExportRows();
  const fname = "khach-hang-" + todayStr() + ".xlsx";
  if (xlsxAvailable()) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "KhachHang");
    XLSX.writeFile(wb, fname);
  } else {
    const csv = rows.map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    downloadBlob(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }), fname.replace(/\.xlsx$/, ".csv"));
  }
}
$("#exportCustomersBtn").addEventListener("click", downloadCustomersExcel);

// Cửa sổ Import file khách hàng — giống cửa sổ Import bên tab Hàng hóa.
function openCustomerImportModal() {
  openModal(`<h3>Nhập khách hàng từ Excel</h3>
    <p class="muted">Cột có dấu * là bắt buộc. Trùng Mã khách hàng sẽ cập nhật thay vì tạo mới.</p>
    <input type="file" id="impCustFile" accept=".xlsx,.xls,.csv" style="display:none">
    <div class="modal-actions" style="justify-content:flex-start">
      <button id="impCustPickBtn" class="btn btn-primary" type="button">📂 Chọn file để nhập</button>
      <button id="impCustExportBtn" class="btn btn-outline" type="button">⬇ File excel mẫu</button>
      <button class="btn btn-ghost" type="button" onclick="closeModal()">Đóng</button>
    </div>
    <div id="impCustResult" class="muted" style="margin-top:12px"></div>`);
  $("#impCustPickBtn").addEventListener("click", () => $("#impCustFile").click());
  $("#impCustExportBtn").addEventListener("click", downloadCustomerTemplateExcel);
  $("#impCustFile").addEventListener("change", handleCustomerImport);
}
$("#importCustomersBtn").addEventListener("click", openCustomerImportModal);

async function handleCustomerImport(e) {
  const f = e.target.files[0]; if (!f) return;
  const res = $("#impCustResult");
  const pickBtn = $("#impCustPickBtn");
  if (pickBtn) pickBtn.disabled = true;
  const done = () => { if (pickBtn) pickBtn.disabled = false; };
  const fail = (msg) => { if (res) res.innerHTML = `<span style="color:var(--red)">File lỗi: ${esc(msg)}</span>`; e.target.value = ""; done(); };
  // Báo ngay là đã nhận file và đang nhập, để người dùng biết app đang làm việc.
  if (res) res.innerHTML = "⏳ Đang nhập…";
  let rows = [];
  try {
    if (/\.xlsx?$/i.test(f.name)) {
      if (!xlsxAvailable()) { fail("không tải được thư viện đọc file Excel. Kiểm tra mạng rồi thử lại."); return; }
      const buf = await f.arrayBuffer();
      const wb = XLSX.read(buf);
      rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    } else if (/\.csv$/i.test(f.name)) {
      rows = parseCsvText(await f.text());
    } else {
      fail("định dạng file không hỗ trợ. Chỉ nhận file .xlsx hoặc .csv theo mẫu."); return;
    }
  } catch (err) { fail("không đọc được file. Hãy dùng file Excel theo mẫu của KOMATI Pos."); return; }
  if (!rows.length) { fail("file trống, không có dữ liệu."); return; }
  const headers = rows[0].map((h) => String(h ?? ""));
  // Đọc theo TÊN cột nên file có thứ tự cột nào cũng nhập đúng.
  const col = {
    code: findCol(headers, ["Mã khách hàng", "Mã khách", "Mã"]),
    name: findCol(headers, ["Tên khách hàng", "Tên khách", "Tên"]),
    phone: findCol(headers, ["Số điện thoại", "Điện thoại", "SĐT", "SDT"]),
    address: findCol(headers, ["Địa chỉ"]),
    note: findCol(headers, ["Ghi chú", "Ghi chu"]),
  };
  if (col.name < 0) { fail("không tìm thấy cột Tên khách hàng trong file. Kiểm tra lại tiêu đề cột."); return; }
  const db = DB.get();
  let added = 0, updated = 0, skipped = 0;
  const skipReasons = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]; if (!r) continue;
    const val = (idx) => idx >= 0 ? String(r[idx] ?? "").trim() : "";
    // Các cột có dấu * trong file mẫu là bắt buộc: Mã khách hàng, Tên khách
    // hàng. Dòng thiếu 1 trong 2 cột này thì bỏ qua và ghi rõ lý do.
    const missing = [];
    const code = val(col.code); if (!code) missing.push("Mã khách hàng");
    const name = val(col.name); if (!name) missing.push("Tên khách hàng");
    if (missing.length) { skipped++; skipReasons.push(`Dòng ${i + 1}: thiếu ${missing.join(", ")}`); continue; }
    const phone = val(col.phone);
    const address = val(col.address);
    const note = val(col.note);
    const existing = db.customers.find((c) => c.code.toLowerCase() === code.toLowerCase());
    // Trùng SĐT với khách khác thì bỏ qua — giống luật ở form thêm khách.
    if (phone) {
      const dup = findCustomerByPhone(db, phone);
      if (dup && dup.id !== existing?.id) { skipped++; skipReasons.push(`Dòng ${i + 1}: SĐT ${phone} đã có khách hàng "${dup.name}"`); continue; }
    }
    if (existing) {
      existing.name = name; existing.phone = phone; existing.address = address; existing.note = note;
      await DB.put("customers", existing);
      updated++;
    } else {
      await DB.put("customers", { id: DB.uid("kh"), code, name, phone, address, note, debt: 0, totalBought: 0 });
      added++;
    }
  }
  e.target.value = "";
  if (res) res.innerHTML = `Đã nhập xong: <b>${added} khách hàng mới</b>, <b>${updated} khách hàng cập nhật</b>${skipped ? `, ${skipped} dòng bỏ qua` : ""}.${skipped ? `<br><span style="color:var(--red)">${skipReasons.slice(0, 10).map(esc).join("<br>")}${skipReasons.length > 10 ? `<br>…và ${skipReasons.length - 10} dòng khác` : ""}</span>` : ""}`;
  renderCustomers();
  done();
}

/* ---------- NHÂN VIÊN ---------- */
// Tab Nhân viên chỉ dành cho admin (Auth.can("employees") đã chặn nhân
// viên ở điều hướng); đây là lớp chặn thứ hai nếu hàm bị gọi trực tiếp.
let staffEmailsSynced = false;
function renderEmployees() {
  if (!isAdminUser()) { $("#employeeList").innerHTML = `<p class="muted">Chỉ quản trị viên mới xem và cài đặt tài khoản nhân viên.</p>`; return; }
  // Khi Quản trị mở tab Nhân viên: tự động đồng bộ toàn bộ nhân viên sang staffEmails (1 lần/phiên).
  if (DB.isFirebase() && !staffEmailsSynced) {
    staffEmailsSynced = true;
    DB.syncAllStaffEmails().catch((e) => { staffEmailsSynced = false; console.warn("Đồng bộ staffEmails chưa được:", e); });
  }
  const db = DB.get();
  $("#employeeList").innerHTML = db.employees.map((e) => `<div class="emp-card">
    <div class="emp-fields">
      <div class="emp-field"><span>Tên đăng nhập</span><b>${esc(e.username)}</b></div>
      <div class="emp-field"><span>Tên nhân viên</span><b>${esc(e.name)}</b></div>
      <div class="emp-field"><span>Vai trò</span><b>${esc(e.role)}</b></div>
    </div>
    <div class="emp-perms"><span>Quyền</span>
      <div class="perm-chips">${(e.permissions || []).map((k) => { const p = Auth.PERMISSIONS.find((x) => x.key === k); return p ? `<span class="badge badge-blue">${esc(p.label)}</span>` : ""; }).join("") || `<span class="muted">—</span>`}</div>
    </div>
    <div class="emp-actions">
      <button class="link-btn" data-act="edit" data-id="${e.id}" type="button">Sửa</button>
      <button class="link-btn" data-act="pass" data-id="${e.id}" type="button">Đổi mật khẩu</button>
      ${e.username !== "admin" ? `<button class="link-btn" data-act="del" data-id="${e.id}" type="button" style="color:var(--red)">Xóa</button>` : ""}
    </div></div>`).join("");
}
$("#employeeList").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  if (!isAdminUser()) { notify("Chỉ quản trị viên mới được cài đặt tài khoản nhân viên."); return; }
  const emp = DB.get().employees.find((x) => x.id === btn.dataset.id);
  if (!emp) return;
  if (btn.dataset.act === "edit") openEmployeeForm(emp);
  if (btn.dataset.act === "pass") openChangePassword(emp);
  if (btn.dataset.act === "del") {
    const me = Auth.me();
    if (emp.username === "admin") { notify("Không thể xóa tài khoản quản trị mặc định (admin)."); return; }
    if (me && emp.id === me.id) { notify("Không thể tự xóa tài khoản đang đăng nhập."); return; }
    if (await confirmBox("Xóa nhân viên", `Xóa nhân viên "${emp.name}" (${emp.username})?`)) {
      await DB.remove("employees", emp.id); renderEmployees();
    }
  }
});
function openEmployeeForm(emp) {
  // Chỉ admin mới được tạo/sửa tài khoản nhân viên (đổi tên, vai trò,
  // quyền, mật khẩu). Nhân viên không được tự thay đổi gì ở đây.
  if (!isAdminUser()) { notify("Chỉ quản trị viên mới được cài đặt tài khoản nhân viên."); return; }
  const perms = emp?.permissions || [];
  // Ô mật khẩu có icon con mắt giống màn hình đăng nhập.
  const pwField = (required) => `<label>Mật khẩu
    <span class="password-wrap">
      <input name="password" type="password" ${required ? "required" : ""} minlength="6" autocomplete="new-password" ${emp ? 'placeholder="Để trống nếu không đổi"' : ""}>
      <button class="eye-btn" type="button" data-eye title="Hiện / ẩn mật khẩu" aria-label="Hiện mật khẩu">${EYE_OPEN}</button>
    </span>
  </label>`;
  const card = openModal(`<h3>${emp ? "Sửa nhân viên" : "Thêm nhân viên mới"}</h3>
    <form id="employeeForm">
      <div class="form-row">
        <label>Tên nhân viên<input name="name" type="text" required value="${esc(emp?.name || "")}"></label>
        <label>Tên đăng nhập<input name="username" type="text" required value="${esc(emp?.username || "")}" ${emp ? "disabled" : ""} autocomplete="off"></label>
      </div>
      ${emp ? `<div class="form-row">
        <label>Vai trò
          <select name="role" id="empRole">
            ${`<option value="" ${!emp?.role ? "selected" : ""}>— Chọn vai trò —</option>` + Object.keys(Auth.ROLE_PRESETS).map((r) => `<option ${emp?.role === r ? "selected" : ""}>${r}</option>`).join("")}
          </select>
        </label>
        ${pwField(false)}
      </div>` : `${pwField(true)}
      <label>Vai trò
        <select name="role" id="empRole">
          ${`<option value="" ${!emp?.role ? "selected" : ""}>— Chọn vai trò —</option>` + Object.keys(Auth.ROLE_PRESETS).map((r) => `<option ${emp?.role === r ? "selected" : ""}>${r}</option>`).join("")}
        </select>
      </label>`}
      <p style="font-weight:600;margin:14px 0 4px">Quyền cho nhân viên</p>
      <div class="perm-grid">
        ${Auth.PERMISSIONS.filter((p) => p.key !== "employees").map((p) => `<label><input type="checkbox" name="perm" value="${p.key}" ${perms.includes(p.key) ? "checked" : ""}> ${esc(p.label)}</label>`).join("")}
      </div>
      <div class="modal-actions"><button type="button" class="btn btn-outline" id="emCancel">Hủy</button>
      <button type="submit" class="btn btn-primary">Lưu nhân viên</button></div>
    </form>`, true);
  // Nút con mắt trong cửa sổ nhân viên (giống màn hình đăng nhập).
  $$("[data-eye]", card).forEach((btn) => (btn.onclick = () => {
    const input = btn.parentElement.querySelector("input");
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    btn.innerHTML = show ? EYE_OFF : EYE_OPEN;
    btn.setAttribute("aria-label", show ? "Ẩn mật khẩu" : "Hiện mật khẩu");
    input.focus();
  }));
  $("#empRole", card).onchange = (e) => {
    const preset = Auth.ROLE_PRESETS[e.target.value] || [];
    $$('input[name="perm"]', card).forEach((cb) => (cb.checked = preset.includes(cb.value)));
  };
  $("#emCancel", card).onclick = () => closeModal();
  $("#employeeForm", card).onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    // Vai trò để trống thì không tạo/sửa được — admin phải chọn vai trò trước.
    if (!fd.get("role")) { notify("Chưa chọn vai trò."); return; }
    // Quyền "Quản lý Nhân viên" là của riêng admin: tài khoản Quản trị luôn
    // giữ đủ toàn bộ quyền trong preset; nhân viên thì loại bỏ "employees".
    let permissions = fd.get("role") === "Quản trị"
      ? Auth.ROLE_PRESETS["Quản trị"].slice()
      : $$('input[name="perm"]:checked', card).map((cb) => cb.value).filter((k) => k !== "employees");
    if (emp) {
      emp.name = fd.get("name").trim();
      emp.role = fd.get("role");
      emp.permissions = permissions;
      await DB.put("employees", emp);
      // Sửa nhân viên: nếu có nhập mật khẩu mới thì đổi luôn (để trống = không đổi).
      const pw = (fd.get("password") || "").trim();
      if (pw) {
        const res = await Auth.setPassword(emp, pw);
        if (!res.ok) notify(res.message || "Không đổi được mật khẩu. Thử lại sau.");
        else notify(res.created ? "Đã tạo tài khoản đăng nhập cho nhân viên này. Nhân viên đăng nhập được bằng mật khẩu mới." : "Đã đổi mật khẩu.");
      }
    } else {
      const username = fd.get("username").trim();
      if (DB.get().employees.find((x) => x.username === username)) { notify("Tên đăng nhập này đã có người dùng."); return; }
      // Chế độ Firebase: tạo tài khoản đăng nhập trước để lấy UID thật làm doc ID
      // trong employees (khớp trực tiếp với employees/$(request.auth.uid) ở firestore.rules).
      let empId = DB.uid("emp");
      let accErr = null;
      if (DB.isFirebase()) {
        const acc = await Auth.createLoginAccount(username, fd.get("password"));
        if (acc && acc.ok && acc.uid) empId = acc.uid;
        else if (acc && !acc.ok) accErr = acc.message || "lỗi không rõ";
      }
      const item = { id: empId, username, name: fd.get("name").trim(), role: fd.get("role"), permissions, phone: "", note: "" };
      await DB.put("employees", item);
      if (DB.isFirebase()) {
        if (accErr) notify(`Đã lưu hồ sơ nhân viên "${username}" nhưng chưa tạo được tài khoản đăng nhập (${accErr}). Nhân viên chưa đăng nhập được — mở "Đổi mật khẩu" của nhân viên này để tạo lại.`);
      } else {
        await Auth.setPassword(item, fd.get("password"));
      }
    }
    closeModal(); renderEmployees();
  };
}
$("#addEmployeeBtn").addEventListener("click", () => openEmployeeForm(null));
function openChangePassword(emp) {
  // Chỉ admin mới được đổi mật khẩu (của mình hoặc của nhân viên).
  // Nhân viên không được tự đổi mật khẩu của mình.
  if (!isAdminUser()) { notify("Chỉ quản trị viên mới được đổi mật khẩu."); return; }
  const isSelf = Auth.me() && Auth.me().username === emp.username;
  const card = openModal(`<h3>Đổi mật khẩu — ${esc(emp.name)}</h3>
    <form id="passForm">
      ${isSelf ? "" : `<label>Mật khẩu hiện tại của ${esc(emp.name)}<input name="p0" type="password" required minlength="6" autocomplete="current-password"></label>`}
      <label>Mật khẩu mới<input name="p1" type="password" required minlength="6" autocomplete="new-password"></label>
      <label>Nhập lại mật khẩu mới<input name="p2" type="password" required minlength="6" autocomplete="new-password"></label>
      <div class="modal-actions"><button type="button" class="btn btn-outline" id="pwCancel">Hủy</button>
      <button type="submit" class="btn btn-primary">Đổi mật khẩu</button></div>
    </form>`);
  $("#pwCancel", card).onclick = () => closeModal();
  $("#passForm", card).onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    if (fd.get("p1") !== fd.get("p2")) { notify("Hai mật khẩu nhập chưa khớp."); return; }
    const res = await Auth.setPassword(emp, fd.get("p1"), fd.get("p0"));
    if (!res.ok) { notify(res.message || "Không đổi được mật khẩu. Thử lại sau."); return; }
    closeModal();
    notify(res.created ? "Đã tạo tài khoản đăng nhập cho nhân viên này. Nhân viên đăng nhập được bằng mật khẩu mới." : "Đã đổi mật khẩu.");
  };
}

/* ---------- SỔ QUỸ ---------- */
// Tiền mặt ròng của các ngày trước (bán hàng tiền mặt + phiếu thu tiền mặt
// − phiếu chi tiền mặt), chỉ tính từ ngày bắt đầu lại Sổ quỹ trở đi
// (settings.cashResetDate — ngày Sếp cho Sổ quỹ về 0 để bắt đầu lại).
// Hình thức thực của một phiếu thu/chi. Phiếu "Thu tiền khách trả" cũ
// (form trả nợ trước đây không có ô hình thức nên không lưu method) không
// nằm trong két — tiền đó khách trả bằng chuyển khoản — nên tính là
// chuyển khoản, không phải tiền mặt. Không có ngoại lệ này, phiếu cũ sẽ
// bị tính là tiền mặt ở quỹ đầu ngày hôm sau trong khi Sổ quỹ trong ngày
// không tính nó (loại phiếu không khớp), làm quỹ đầu ngày thừa đúng số
// tiền của phiếu đó.
function entryMethod(x) {
  if (!x.method && x.category === "Thu tiền khách trả") return "transfer";
  return x.method || "cash";
}
// Các loại phiếu thu/chi tay được tính vào quỹ tiền mặt (dùng chung cho cashBeforeAmount và renderCashbook).
const CASHBOOK_IN_CATS = ["Khách trả nợ", "Thu tiền khách trả", "Thu khác"];
const CASHBOOK_OUT_CATS = ["Mua vật dụng", "Giao ca", "Chi khác", "Chi hộ phí ship"];
function cashBeforeAmount(orders, cashEntries, date, resetDate) {
  const afterReset = (d) => !resetDate || d >= resetDate;
  const fromOrders = orders.filter((o) => o.date < date && afterReset(o.date) && o.status === "completed" && (o.payment === "cash" || o.payment === "cod")).reduce((s, o) => s + cashInOf(o), 0);
  // Đồng bộ tập category với renderCashbook để quỹ cuối ngày hôm trước luôn khớp quỹ đầu ngày hôm sau.
  const fromEntries = cashEntries.filter((x) =>
    x.date < date && afterReset(x.date) && entryMethod(x) === "cash" &&
    ((x.type === "in" && CASHBOOK_IN_CATS.includes(x.category)) || (x.type === "out" && CASHBOOK_OUT_CATS.includes(x.category)))
  ).reduce((s, x) => s + (x.type === "in" ? x.amount : -x.amount), 0);
  return fromOrders + fromEntries;
}
function renderCashbook() {
  const db = DB.get();
  const date = $("#cashDate").value || todayStr();
  $("#cashDate").value = date;
  const entries = db.cashEntries.filter((x) => x.date === date);
  const isCash = (x) => entryMethod(x) === "cash";
  const isTransfer = (x) => entryMethod(x) === "transfer";
  // Phiếu "Thu khác" ghi chú "Quỹ đầu ngày" là quỹ mở đầu — chỉ tính phiếu tiền mặt để khớp quỹ két ngày hôm sau.
  const normNote = (s) => normHeader(String(s || "").replace(/đ/gi, "d"));
  const isOpeningVoucher = (x) => isCash(x) && x.type === "in" && x.category === "Thu khác" && normNote(x.note).includes("quydaungay");
  const openingToday = entries.filter(isOpeningVoucher).reduce((s, x) => s + x.amount, 0);
  // Quỹ đầu ngày = phiếu quỹ nhập trong ngày + tiền mặt ròng của các ngày
  // trước (chỉ tính từ ngày bắt đầu lại Sổ quỹ nếu đã đặt).
  const cashBefore = cashBeforeAmount(db.orders, db.cashEntries, date, db.settings && db.settings.cashResetDate);
  const opening = openingToday + cashBefore;
  const ordersToday = db.orders.filter((o) => o.date === date && o.status === "completed");
  const cashSales = ordersToday.filter((o) => o.payment === "cash" || o.payment === "cod").reduce((s, o) => s + cashInOf(o), 0);
  const transferSales = ordersToday.filter((o) => o.payment === "transfer" || (o.payment === "cod" && o.codMethod === "transfer")).reduce((s, o) => s + transferInOf(o), 0);
  const debtSales = ordersToday.filter((o) => o.payment === "debt").reduce((s, o) => s + orderStats(o).revenue, 0);
  // Phiếu "Bán hàng" / "Bán hàng ghi nợ" là phiếu tự sinh theo đơn hàng,
  // đã tính trong cashSales / transferSales / debtSales nên loại khỏi tổng
  // phiếu thu để khỏi tính 2 lần. Phiếu quỹ cũng loại khỏi thu trong ngày
  // vì đã tính trong quỹ đầu ngày.
  const vouchers = entries.filter((x) => x.category !== "Bán hàng" && x.category !== "Bán hàng ghi nợ" && !isOpeningVoucher(x));
  const sumCat = (list, cat) => list.filter((x) => x.category === cat).reduce((s, x) => s + x.amount, 0);
  const inCash = vouchers.filter((x) => x.type === "in" && isCash(x));
  const inTransfer = vouchers.filter((x) => x.type === "in" && isTransfer(x));
  const outCash = vouchers.filter((x) => x.type === "out" && isCash(x));
  const outTransfer = vouchers.filter((x) => x.type === "out" && isTransfer(x));
  // Trả nợ gồm cả "Khách trả nợ" (phiếu thu thường + form trả nợ mới) và
  // "Thu tiền khách trả" (phiếu trả nợ cũ trước khi chuẩn hoá loại phiếu).
  const isRepay = (x) => x.category === "Khách trả nợ" || x.category === "Thu tiền khách trả";
  const repayCash = inCash.filter(isRepay).reduce((s, x) => s + x.amount, 0);
  const repayTransfer = inTransfer.filter(isRepay).reduce((s, x) => s + x.amount, 0);
  const otherCash = sumCat(inCash, "Thu khác");
  const otherTransfer = sumCat(inTransfer, "Thu khác");
  const buyCash = sumCat(outCash, "Mua vật dụng");
  const buyTransfer = sumCat(outTransfer, "Mua vật dụng");
  const shiftCash = sumCat(outCash, "Giao ca");
  const shiftTransfer = sumCat(outTransfer, "Giao ca");
  const miscCash = sumCat(outCash, "Chi khác");
  const miscTransfer = sumCat(outTransfer, "Chi khác");
  // Chi hộ phí ship: tiền mặt rút từ két trả shipper — phải trừ khỏi két
  // (đây chính là khoản hay bị quên ghi làm hụt tiền cuối ngày).
  const shipCash = sumCat(outCash, "Chi hộ phí ship");
  const shipTransfer = sumCat(outTransfer, "Chi hộ phí ship");
  const cashOnHand = opening + cashSales + repayCash + otherCash - buyCash - shiftCash - miscCash - shipCash;
  const transferToday = transferSales + repayTransfer + otherTransfer - buyTransfer - shiftTransfer - miscTransfer - shipTransfer;
  $("#cashOpening").textContent = fmt(opening) + "đ";
  $("#cashOpeningDate").textContent = dLabel(date);
  $("#cashOnHand").textContent = fmt(cashOnHand) + "đ";
  $("#cashTransfer").textContent = fmt(transferToday) + "đ";
  $("#cashDebt").textContent = fmt(debtSales) + "đ";
  // Bảng chi tiết: dòng nào cả 2 cột đều 0 thì ẩn cho gọn.
  const dRow = (label, a, b) => (a || b) ? `<tr><td>${label}</td><td class="num">${fmt(a)}đ</td><td class="num">${fmt(b)}đ</td></tr>` : "";
  const dRowNeg = (label, a, b) => (a || b) ? `<tr><td>${label}</td><td class="num" style="color:var(--red)">−${fmt(a)}đ</td><td class="num" style="color:var(--red)">−${fmt(b)}đ</td></tr>` : "";
  const thuRows = dRow("Bán hàng", cashSales, transferSales) + dRow("Khách trả nợ", repayCash, repayTransfer) + dRow("Thu khác", otherCash, otherTransfer);
  const chiRows = dRowNeg("Mua vật dụng", buyCash, buyTransfer) + dRowNeg("Giao ca", shiftCash, shiftTransfer) + dRowNeg("Chi khác", miscCash, miscTransfer) + dRowNeg("Chi hộ phí ship", shipCash, shipTransfer);
  $("#cashDetailBody").innerHTML = (thuRows || chiRows)
    ? (thuRows ? `<tr><td colspan="3" style="font-weight:700;background:#f8fafc">Thu vào</td></tr>` + thuRows : "")
    + (chiRows ? `<tr><td colspan="3" style="font-weight:700;background:#f8fafc">Chi ra</td></tr>` + chiRows : "")
    : `<tr><td colspan="3" class="muted" style="text-align:center;padding:16px">Chưa có thu / chi trong ngày này.</td></tr>`;
  const methodLabel = (x) => {
    const m = entryMethod(x);
    if (m === "transfer") return "Chuyển khoản";
    if (m === "debt") return "Ghi nợ";
    if (x.category === "Bán hàng" && (x.note || "").includes("Chuyển khoản")) return "Chuyển khoản";
    if (x.category === "Bán hàng ghi nợ") return "Ghi nợ";
    return "Tiền mặt";
  };
  $("#cashTable").innerHTML = entries.sort((a, b) => (b.time || "").localeCompare(a.time || "")).map((x) => {
    // Phiếu từ đơn hàng (v128-dev): không cho xóa, hiện rõ mã đơn để
    // admin biết phiếu này thuộc đơn nào mà sang tab Đơn hàng xử lý.
    const fromOrder = isOrderVoucher(x);
    const oCode = fromOrder ? orderCodeOf(x, db.orders) : "";
    return `<tr>
    <td><b>${esc(x.code)}</b></td>
    <td>${dLabel(x.date)} ${x.time ? new Date(x.time).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" }) : ""}</td>
    <td>${esc(x.category)}${fromOrder && oCode ? `<br><span class="muted" style="font-size:12px">Đơn hàng ${esc(oCode)}</span>` : ""}</td>
    <td>${methodLabel(x)}</td>
    <td>${esc(x.person || "—")}</td>
    <td class="num" style="color:${x.type === "in" ? "var(--green)" : "var(--red)"};font-weight:700">${x.type === "in" ? "+" : "−"}${fmt(x.amount)}</td>
    <td>${!fromOrder && isAdminUser() ? `<button class="link-btn" data-del="${x.id}" type="button" style="color:var(--red)">Xóa</button>` : ""}</td></tr>`;
  }).join("")
    || `<tr><td colspan="7" class="muted" style="text-align:center;padding:24px">Chưa có phiếu thu / chi trong ngày này.</td></tr>`;
  // Tiền ship đã ứng cho khách nợ (đã trả shipper nhưng khách chưa trả
  // hết): chỉ tính các đơn nợ đã có phiếu chi hộ, theo tỉ lệ công nợ
  // còn lại của từng khách trên tổng các đơn nợ của họ (trả hết thì về
  // 0, chưa trả gì thì đủ số ship).
  const paidShipIds = new Set(db.cashEntries.filter((x) => x.category === "Chi hộ phí ship" && x.orderId).map((x) => x.orderId));
  let shipAdvanced = 0;
  for (const c of db.customers) {
    const dOrders = db.orders.filter((o) => o.customerId === c.id && o.payment === "debt" && o.status === "completed" && paidShipIds.has(o.id));
    const totRev = dOrders.reduce((s, o) => s + orderStats(o).revenue, 0);
    const totShip = dOrders.reduce((s, o) => s + (o.shipping || 0), 0);
    if (totRev > 0 && (c.debt || 0) > 0) shipAdvanced += totShip * Math.min(1, (c.debt || 0) / totRev);
  }
  shipAdvanced = Math.round(shipAdvanced);
  const shipNote = $("#cashShipNote");
  if (shipNote) shipNote.textContent = shipAdvanced > 0 ? `Tiền ship đã ứng cho khách nợ (đã trả shipper, chờ khách trả): ${fmt(shipAdvanced)}đ` : "";
}
$("#cashDate").addEventListener("change", async () => {
  const val = $("#cashDate").value;
  if (val && DB.isFirebase() && !DB.isFullHistoryLoaded() && val < DB.historyCutoffDate()) {
    await ensureFullHistory($("#loadOldCashBtn"), true);
  }
  renderCashbook();
});
// Phiếu thu / chi sinh ra từ đơn hàng (v128-dev): mọi phiếu do POS tạo
// ("Bán hàng", "Bán hàng ghi nợ", "Chi hộ phí ship") và do hủy / trả đơn
// tạo ("Hoàn tiền trả hàng") đều mang orderId. Xóa phiếu này ở Sổ quỹ
// sẽ làm lệch số liệu với đơn hàng bên tab Đơn hàng (đơn vẫn còn, tiền
// đã mất) nên KHÔNG cho xóa — muốn điều chỉnh thì sang tab Đơn hàng hủy
// / trả đơn đó. Chỉ phiếu trả nợ + phiếu nhập tay ở Sổ quỹ (không có
// orderId, không thuộc 4 loại trên) mới xóa được. Kiểm cả loại phiếu để
// khóa luôn phiếu đơn hàng cũ nào đó lỡ không có orderId.
const ORDER_VOUCHER_CATS = ["Bán hàng", "Bán hàng ghi nợ", "Hoàn tiền trả hàng", "Chi hộ phí ship"];
function isOrderVoucher(x) {
  return !!(x && (x.orderId || ORDER_VOUCHER_CATS.includes(x.category)));
}
// Mã đơn hàng của 1 phiếu (để hiện "Đơn hàng HD..."): tra theo orderId,
// nếu đơn không còn trong kho thì moi mã từ ghi chú (ghi chú luôn chứa
// mã đơn, VD "Bán hàng HD261201012").
function orderCodeOf(x, orders) {
  if (!x) return "";
  const o = (orders || []).find((k) => k.id === x.orderId);
  if (o && o.code) return o.code;
  const m = String(x.note || "").match(/HD\d+/);
  return m ? m[0] : (x.orderId || "");
}
// Phiếu thu trả nợ có gắn khách hàng không? (cả tên loại cũ "Thu tiền khách trả"
// còn sót từ trước v100 — cùng là phiếu khách trả nợ.)
function isDebtRepayVoucher(x) {
  return !!(x && x.type === "in" && (x.category === "Khách trả nợ" || x.category === "Thu tiền khách trả") && x.customerId);
}
// Trả lại công nợ khi xóa phiếu trả nợ (v127-dev): lúc tạo phiếu trả nợ, app
// đã trừ tiền vào nợ của khách; xóa phiếu thì phải cộng lại đúng số đó thì
// số liệu mới khớp (VD khách nợ 300k, trả 300k rồi đổi ý lấy lại tiền — xóa
// phiếu thu thì nợ phải về lại 300k). Chỉ áp dụng cho phiếu trả nợ có gắn
// khách; các phiếu khác không có công nợ đi kèm nên xóa là xong (Quỹ trong
// két tính từ phiếu nên tự khớp khi phiếu bị xóa).
async function restoreDebtForDeletedVoucher(x) {
  if (!isDebtRepayVoucher(x)) return false;
  const c = DB.get().customers.find((k) => k.id === x.customerId);
  if (!c) return false;
  // Ưu tiên hoàn đúng số nợ thực tế đã trừ (appliedDebt) nếu có lưu trên phiếu.
  const restoreAmt = x.appliedDebt != null ? (Number(x.appliedDebt) || 0) : (Number(x.amount) || 0);
  c.debt = (c.debt || 0) + restoreAmt;
  await DB.put("customers", c);
  return true;
}
$("#cashTable").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-del]");
  if (!btn) return;
  // Chỉ quản trị viên mới được xóa phiếu thu / chi (v77-dev): nhân viên
  // có sai sót thì báo quản trị viên xóa giúp — nút Xóa đã ẩn với nhân
  // viên ở trên, đây là lớp chặn thứ hai phòng khi gọi trực tiếp.
  if (!isAdminUser()) { notify("Chỉ quản trị viên mới được xóa phiếu thu / chi. Nhân viên có sai sót thì báo quản trị viên xóa giúp."); return; }
  const x = DB.get().cashEntries.find((e) => e.id === btn.dataset.del);
  // Phiếu từ đơn hàng không xóa được ở Sổ quỹ (v128-dev) — lớp chặn thứ
  // hai phòng khi gọi trực tiếp; nút Xóa đã ẩn ở bảng trên rồi.
  if (isOrderVoucher(x)) { notify(`Phiếu này sinh ra từ đơn hàng ${orderCodeOf(x, DB.get().orders)} — không xóa được ở Sổ quỹ. Muốn điều chỉnh thì sang tab Đơn hàng hủy / trả đơn đó.`); return; }
  const isRepay = isDebtRepayVoucher(x);
  const cName = isRepay ? ((DB.get().customers.find((k) => k.id === x.customerId) || {}).name || "") : "";
  const msg = isRepay
    ? `Xóa phiếu thu trả nợ này? Số tiền ${fmt(x.amount)}đ sẽ được cộng lại vào công nợ của ${cName || "khách hàng"}.`
    : "Xóa phiếu thu / chi này?";
  if (await confirmBox("Xóa phiếu", msg)) {
    await DB.remove("cashEntries", btn.dataset.del);
    const restored = await restoreDebtForDeletedVoucher(x);
    if (x) DB.logActivity(`Xóa phiếu ${x.code} — ${x.category} ${fmt(x.amount)}đ${restored ? " (đã cộng lại vào công nợ khách)" : ""}`, x.amount, "🗑️");
    renderCashbook();
  }
});
function openCashVoucher(type) {
  if (!Auth.can("cashbook")) { notify("Tài khoản này không có quyền thao tác Sổ quỹ."); return; }
  const db = DB.get();
  let cvCustomerId = null;
  const card = openModal(`<h3>${type === "in" ? "Phiếu thu" : "Phiếu chi"}</h3>
    <form id="cashForm">
      <label>Số tiền<input id="cvAmount" name="amount" type="text" inputmode="numeric" required></label>
      <label>Hình thức
        <select name="method">
          <option value="cash">Tiền mặt</option>
          <option value="transfer">Chuyển khoản</option>
        </select>
      </label>
      <label>${type === "in" ? "Loại thu" : "Loại chi"}
        <select name="category" id="cvCategory">
          ${type === "in"
    ? `<option>Khách trả nợ</option><option>Thu khác</option>`
    : `<option>Mua vật dụng</option><option>Giao ca</option><option>Chi hộ phí ship</option><option>Chi khác</option>`}
        </select>
      </label>
      ${type === "in" ? `<div id="cvCustRow">
        <label>Khách hàng (nếu là thu nợ)</label>
        <div class="pos-cust">
          <input id="cvCustSearch" type="text" placeholder="🔍 Tìm khách hàng (tên, SĐT, địa chỉ)…" autocomplete="off">
          <div id="cvCustResults" class="pos-cust-results" hidden></div>
        </div>
        <div id="cvCustPicked"></div>
      </div>` : ""}
      <label>Người nộp / nhận<input name="person" type="text"></label>
      <label>Ngày<input name="date" type="date" value="${todayStr()}"></label>
      <label>Ghi chú<input name="note" type="text"></label>
      <div class="modal-actions"><button type="button" class="btn btn-outline" id="cvCancel">Hủy</button>
      <button type="submit" class="btn btn-primary">Tạo phiếu</button></div>
    </form>`);
  // Phiếu thu: tìm khách hàng theo tên / SĐT / mã / địa chỉ (như ô tìm khách ở POS),
  // chỉ hiện khi loại thu là "Khách trả nợ".
  if (type === "in") {
    const search = $("#cvCustSearch", card), box = $("#cvCustResults", card);
    const renderPicked = () => {
      const picked = $("#cvCustPicked", card);
      const c = cvCustomerId ? DB.get().customers.find((x) => x.id === cvCustomerId) : null;
      picked.innerHTML = c ? `<div class="pos-cust-picked"><span>${esc(c.name)}${c.phone ? " — " + esc(c.phone) : ""}${(c.debt || 0) > 0 ? `<span class="debt">(nợ ${fmt(c.debt)}đ)</span>` : ""}</span><button type="button" id="cvCustClear" class="link-btn">✕</button></div>` : "";
      const clr = $("#cvCustClear", card);
      if (clr) clr.onclick = () => { cvCustomerId = null; renderPicked(); };
    };
    const syncRow = () => {
      const show = $("#cvCategory", card).value === "Khách trả nợ";
      $("#cvCustRow", card).hidden = !show;
      if (!show) { cvCustomerId = null; renderPicked(); }
    };
    $("#cvCategory", card).addEventListener("change", syncRow);
    search.addEventListener("input", () => {
      const q = search.value.trim();
      if (!q) { box.hidden = true; box.innerHTML = ""; return; }
      const list = DB.get().customers.filter((c) => matchKeywords([c.name, c.phone, c.code, c.address], q)).slice(0, 6);
      box.innerHTML = list.map((c) => `<button type="button" data-cid="${c.id}">${esc(c.name)}${c.phone ? " — " + esc(c.phone) : ""}${(c.debt || 0) > 0 ? ` <span style="color:var(--red)">(nợ ${fmt(c.debt)}đ)</span>` : ""}${c.address ? `<br><span class="muted" style="font-size:12.5px">${esc(c.address)}</span>` : ""}</button>`).join("")
        || `<button type="button" disabled>Không tìm thấy khách hàng</button>`;
      box.hidden = false;
      $$("[data-cid]", box).forEach((b) => (b.onclick = () => { cvCustomerId = b.dataset.cid; box.hidden = true; search.value = ""; renderPicked(); }));
    });
    card.addEventListener("click", (e) => { if (!e.target.closest(".pos-cust")) box.hidden = true; });
    syncRow();
  }
  $("#cvCancel", card).onclick = () => closeModal();
  // Ô số tiền hiện dấu chấm phân cách nghìn khi gõ (như các ô tiền ở POS):
  // 789500 → "789.500". Đọc lại bằng readMoneyField (moneyInput đọc "789.500"
  // thành 789 nên không dùng).
  $("#cvAmount", card).addEventListener("input", () => fmtMoneyField($("#cvAmount", card)));
  let cvSaving = false;
  $("#cashForm", card).onsubmit = async (e) => {
    e.preventDefault();
    if (cvSaving) return;
    const fd = new FormData(e.target);
    const amount = readMoneyField($("#cvAmount", card));
    if (amount <= 0) { notify("Nhập số tiền lớn hơn 0."); return; }
    const customerId = type === "in" ? cvCustomerId : null;
    const category = fd.get("category");
    cvSaving = true;
    const saveBtn = card.querySelector('#cashForm button[type="submit"]');
    const cancelBtn = $("#cvCancel", card);
    const oldText = saveBtn ? saveBtn.textContent : "";
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = "Đang lưu…"; }
    if (cancelBtn) cancelBtn.disabled = true;
    try {
      let targetCust = null;
      let appliedDebt = null;
      if (type === "in" && customerId && category === "Khách trả nợ") {
        // Chỉ tải chọn lọc customers, cashEntries và orders thay vì toàn bộ 10 collection.
        try { await DB.reloadCollections(["customers", "cashEntries", "orders"]); } catch (_) { /* dùng cache nếu mất mạng */ }
        targetCust = DB.get().customers.find((x) => x.id === customerId) || null;
        if (targetCust) {
          const curDebt = targetCust.debt || 0;
          if (amount > curDebt) {
            notify(`Số tiền thu (${fmt(amount)}đ) lớn hơn công nợ hiện tại của ${targetCust.name} (${fmt(curDebt)}đ).`);
            return;
          }
          appliedDebt = amount;
        }
      }
      const entry = { id: DB.uid(type === "in" ? "pt" : "pc"), code: (type === "in" ? "PT" : "PC") + Date.now().toString().slice(-6), date: fd.get("date") || todayStr(), time: new Date().toISOString(), type, category, method: fd.get("method") || "cash", amount, person: fd.get("person").trim(), note: fd.get("note").trim(), customerId };
      if (appliedDebt != null) entry.appliedDebt = appliedDebt;
      await DB.put("cashEntries", entry);
      if (targetCust && appliedDebt != null) {
        targetCust.debt = Math.max(0, (targetCust.debt || 0) - appliedDebt);
        await DB.put("customers", targetCust);
      }
      // Ghi nhật ký cửa hàng (Hoạt động gần đây ở Tổng quan).
      const note = (fd.get("note") || "").trim();
      if (type === "in" && category === "Khách trả nợ") {
        const c = targetCust || (customerId ? DB.get().customers.find((x) => x.id === customerId) : null);
        DB.logActivity(`${c ? c.name : "Khách hàng"} trả nợ`, amount, "💵");
      } else if (type === "in") DB.logActivity(`Phiếu thu ${category}${note ? " — " + note : ""}`, amount, "💵");
      else DB.logActivity(`Phiếu chi ${category}${note ? " — " + note : ""}`, amount, "💸");
      closeModal(); renderCashbook();
    } catch (err) {
      console.error("Tạo phiếu sổ quỹ thất bại:", err);
      notify(`Lưu phiếu chưa xong (${(err && err.message) || "lỗi không rõ"}). Kiểm tra mạng rồi thử lại.`);
    } finally {
      cvSaving = false;
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = oldText; }
      if (cancelBtn) cancelBtn.disabled = false;
    }
  };
}
$("#addReceiptBtn").addEventListener("click", () => openCashVoucher("in"));
$("#addPaymentBtn").addEventListener("click", () => openCashVoucher("out"));

/* ---------- IN ẤN ---------- */
function renderPrintSettings() {
  const s = DB.get().settings;
  $("#setStoreName").value = s.storeName || "";
  $("#setStoreAddress").value = s.storeAddress || "";
  $("#setStorePhone").value = s.storePhone || "";
  $("#setReceiptFooter").value = s.receiptFooter || "";
  $("#setReceiptFontSize").value = String(s.receiptFontSize || 12);
  $("#setShowLogo").checked = !!s.showLogo;
  $("#setShowAddress").checked = !!s.showAddress;
  $("#setReceiptTitle").value = s.receiptTitle || "HÓA ĐƠN BÁN HÀNG";
  $("#setCustName").checked = s.receiptCustName !== false;
  $("#setCustAddr").checked = !!s.receiptCustAddr;
  $("#setCustPhone").checked = !!s.receiptCustPhone;
  const prev = $("#storeLogoPreview");
  if (s.logo) { prev.src = s.logo; $("#logoPreviewWrap").hidden = false; } else $("#logoPreviewWrap").hidden = true;
  renderReceiptPreview();
}
let pendingLogo = null;
let pendingLogoRemoved = false;
$("#uploadLogoBtn").addEventListener("click", () => $("#setStoreLogo").click());
$("#setStoreLogo").addEventListener("change", (e) => {
  const f = e.target.files[0]; if (!f) return;
  const r = new FileReader();
  r.onload = () => { pendingLogo = r.result; pendingLogoRemoved = false; const p = $("#storeLogoPreview"); p.src = pendingLogo; $("#logoPreviewWrap").hidden = false; renderReceiptPreview(); };
  r.readAsDataURL(f);
});
// Nút X trên ảnh logo: đánh dấu xóa tạm trong khung xem trước (chỉ ghi thật khi bấm "Lưu cài đặt in").
$("#removeLogoBtn").addEventListener("click", () => {
  if (!isAdminUser()) { notify("Chỉ quản trị viên mới được thay đổi cài đặt in."); return; }
  pendingLogo = null;
  pendingLogoRemoved = true;
  $("#logoPreviewWrap").hidden = true;
  $("#setStoreLogo").value = "";
  renderReceiptPreview();
});
function sampleOrderForPreview() {
  return {
    code: "HD000001", date: todayStr(), time: new Date().toISOString(), customerName: "Chị Lan",
    customerAddress: "12 Nguyễn Huệ, TP Huế", customerPhone: "0905 123 456",
    items: [
      { productId: "x", name: "Quả Anh Đào (Cherry) Đỏ Royal Lynn ÚC", unit: "Kg", qty: 2, price: 775000, discount: 0 },
      { productId: "y", name: "Quả quýt tươi đóng 2kg/hộp", unit: "Hộp", qty: 1, price: 180000, discount: 10000 },
    ],
    discountValue: 20000, shipping: 15000, payment: "cash", status: "completed",
  };
}
function buildReceiptHTML(o, settingsOverride) {
  const s = settingsOverride || DB.get().settings;
  const st = orderStats(o);
  const fs = s.receiptFontSize || 12;
  const timeObj = o.time ? new Date(o.time) : null;
  const timeTxt = timeObj && !isNaN(timeObj.getTime()) ? timeObj.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" }) : "";
  const dateTxt = o.date ? dLabel(o.date) : dLabel(todayStr());
  // Thông tin khách in trên hóa đơn: chỉ những mục được tích ở tab In ấn
  // (mặc định chỉ Tên). Địa chỉ/SĐT lấy từ hồ sơ khách (theo customerId);
  // đơn xem trước dùng địa chỉ/SĐT mẫu ghi sẵn trên đơn.
  const cust = (o.customerId && DB.get().customers.find((c) => c.id === o.customerId)) || {};
  const custAddr = o.customerAddress || cust.address || "";
  const custPhone = o.customerPhone || cust.phone || "";
  const custLines = [
    s.receiptCustName !== false ? `<div>Khách hàng: ${esc(o.customerName || "Khách lẻ")}</div>` : "",
    s.receiptCustAddr && custAddr ? `<div>Địa chỉ: ${esc(custAddr)}</div>` : "",
    s.receiptCustPhone && custPhone ? `<div>ĐT: ${esc(custPhone)}</div>` : "",
  ].filter(Boolean).join("");
  const logoUrl = safeImgUrl(s.logo);
  return `<div class="receipt" style="font-size:${fs}px">
    ${s.showLogo && logoUrl ? `<div class="c"><img src="${esc(logoUrl)}" style="max-width:48mm;max-height:20mm" alt=""></div>` : ""}
    <h4>${esc(s.storeName || "KOMATI Pos")}</h4>
    ${s.showAddress ? `<div class="c">${esc(s.storeAddress || "")}<br>ĐT: ${esc(s.storePhone || "")}</div>` : ""}
    <hr>
    <div class="c"><b>${esc(s.receiptTitle || "HÓA ĐƠN BÁN HÀNG")}</b><br>${esc(o.code)} — ${dateTxt}${timeTxt ? " " + timeTxt : ""}</div>
    ${custLines}
    <hr>
    <div class="rc-items">
    <div class="rc-head"><span>Sản phẩm</span><span>SL</span><span>T.Tiền</span></div>
    ${o.items.map((it, i) => {
      const lineTotal = it.price * it.qty - (it.discount || 0);
      const unitEff = it.qty ? lineTotal / it.qty : it.price;
      const priceHtml = it.discount ? `${fmt(unitEff)} <s>${fmt(it.price)}</s>` : `${fmt(it.price)}`;
      return `<div class="rc-item">
      <div class="rc-name">${i + 1}. ${esc(it.name)}</div>
      <div class="rc-line"><span class="rc-price">${priceHtml}</span><span class="rc-qty">${it.qty}</span><span class="rc-total">${fmt(lineTotal)}</span></div>
    </div>`;
    }).join("")}
    </div>
    <hr>
    <div class="r"><span>Số lượng sản phẩm</span><span>${fmtQty(o.items.reduce((a, it) => a + (Number(it.qty) || 0), 0))}</span></div>
    <div class="r"><span>Giảm giá HĐ</span><span>−${fmt(o.discountValue || 0)}</span></div>
    <div class="r"><span>Thu khác (ship)</span><span>${fmt(o.shipping || 0)}</span></div>
    <div class="r" style="font-weight:700;font-size:1.15em"><span>TỔNG TIỀN</span><span>${fmt(st.revenue)}đ</span></div>
    <div class="r"><span>Thanh toán</span><span>${payLabelOrder(o)}</span></div>
    <hr>
    <div class="c">${esc(s.receiptFooter || "")}</div>
  </div>`;
}
function renderReceiptPreview() {
  // Dùng bản sao settings để xem trước, không ghi đè trực tiếp DB.get().settings khi chưa bấm Lưu.
  const base = DB.get().settings || {};
  const previewSettings = {
    ...base,
    logo: pendingLogoRemoved ? "" : (pendingLogo || base.logo || ""),
    receiptFontSize: parseInt($("#setReceiptFontSize").value) || 12,
    showLogo: $("#setShowLogo").checked,
    showAddress: $("#setShowAddress").checked,
    receiptTitle: $("#setReceiptTitle").value.trim() || "HÓA ĐƠN BÁN HÀNG",
    receiptCustName: $("#setCustName").checked,
    receiptCustAddr: $("#setCustAddr").checked,
    receiptCustPhone: $("#setCustPhone").checked,
  };
  $("#receiptPreview").innerHTML = buildReceiptHTML(sampleOrderForPreview(), previewSettings);
}
["setReceiptFontSize", "setShowLogo", "setShowAddress", "setCustName", "setCustAddr", "setCustPhone"].forEach((id) => $("#" + id).addEventListener("change", renderReceiptPreview));
$("#setReceiptTitle").addEventListener("input", renderReceiptPreview);
$("#savePrintSettings").addEventListener("click", async () => {
  if (!isAdminUser()) { notify("Chỉ quản trị viên mới được lưu cài đặt in."); return; }
  const s = DB.get().settings;
  s.storeName = $("#setStoreName").value.trim();
  s.storeAddress = $("#setStoreAddress").value.trim();
  s.storePhone = $("#setStorePhone").value.trim();
  s.receiptFooter = $("#setReceiptFooter").value.trim();
  s.receiptFontSize = parseInt($("#setReceiptFontSize").value) || 12;
  s.showLogo = $("#setShowLogo").checked;
  s.showAddress = $("#setShowAddress").checked;
  s.receiptTitle = $("#setReceiptTitle").value.trim() || "HÓA ĐƠN BÁN HÀNG";
  s.receiptCustName = $("#setCustName").checked;
  s.receiptCustAddr = $("#setCustAddr").checked;
  s.receiptCustPhone = $("#setCustPhone").checked;
  if (pendingLogoRemoved) { s.logo = ""; pendingLogoRemoved = false; }
  if (pendingLogo) { s.logo = pendingLogo; pendingLogo = null; }
  await DB.put("settings", s);
  renderReceiptPreview();
  notify("Đã lưu cài đặt in.");
});
$("#printTestBtn").addEventListener("click", () => printOrder(sampleOrderForPreview()));
function printOrder(o) {
  const el = $("#receiptPrint");
  el.innerHTML = buildReceiptHTML(o);
  el.hidden = false;
  setTimeout(() => { window.print(); setTimeout(() => { el.hidden = true; }, 500); }, 100);
}

boot();

/* ---------- KIỂM KHO (theo từng lô hàng) ---------- */
function openStockCheck() {
  if (!Auth.can("products")) { notify("Tài khoản này không có quyền kiểm kho."); return; }
  const db = DB.get();
  const history = (db.stockChecks || []).slice().sort((a, b) => (b.time || "").localeCompare(a.time || "")).slice(0, 5);
  const card = openModal(`<h3>📋 Kiểm kho</h3>
    <p class="muted">Chọn các mặt hàng còn tồn để kiểm. Nhập số lượng đếm thực tế — tồn kho sẽ được cập nhật theo số đếm. Hàng có hạn sử dụng được kiểm theo từng lô: chọn đúng lô cần kiểm (VD: Bánh trứng có 2 lô HSD 26/12/2026 và 26/10/2027 thì đếm riêng từng lô). Nút <b>Hết hàng</b> đưa số lượng lô đó về 0.</p>
    <div class="toolbar" style="margin-top:10px">
      <input id="scSearch" type="search" placeholder="Tìm theo mã, tên hàng, mã lô…" autocomplete="off">
      <select id="scCategoryFilter"><option value="">Tất cả nhóm hàng</option>${db.categories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select>
      <label class="check" style="margin:0"><input id="scOnlyStock" type="checkbox" checked> Chỉ hiện hàng còn tồn</label>
    </div>
    <label class="check"><input id="scCheckAll" type="checkbox"> Chọn tất cả mặt hàng đang hiện</label>
    <div style="max-height:60vh;overflow:auto;border:1px solid var(--line);border-radius:8px">
      <table class="tbl" style="min-width:0"><thead><tr><th class="cb"></th><th>Sản phẩm / Lô hàng</th><th class="num">Tồn hệ thống</th><th class="num">Đếm thực tế</th><th class="num">Chênh lệch</th><th></th></tr></thead>
      <tbody id="scTable"></tbody></table>
    </div>
    <p id="scSummary" class="muted" style="margin:10px 0 0"></p>
    ${history.length ? `<h3 style="margin-top:16px">Lịch sử kiểm kho gần đây</h3>
    <div>${history.map((h) => `<div class="rank-row"><span>${new Date(h.time).toLocaleString("vi-VN")} — ${esc(h.code)}</span><b>${h.items.length} dòng kiểm · chênh lệch ${fmt(h.totalDiff)} </b></div>`).join("")}</div>` : ""}
    <div class="modal-actions">
      <button type="button" class="btn btn-outline" id="scCancel">Hủy</button>
      <button type="button" class="btn btn-primary" id="scSave">Lưu kiểm kho</button>
    </div>`, "xl");

  // Tích chọn do admin tự quyết: lọc/tìm kiếm KHÔNG tự tích hàng loạt,
  // chỉ có ô "Chọn tất cả" mới tích hàng loạt các dòng đang hiện.
  const scSel = new Set(); // khóa "productId|lotId"
  const scCounts = new Map(); // lưu { "productId|lotId": countedQty } để không mất số đếm khi lọc/tìm kiếm
  let scCat = "";
  let scSaving = false;
  function getSysQty(pid, lotId) {
    const p = db.products.find((x) => x.id === pid);
    if (!p) return 0;
    if (lotId) {
      const lot = (p.lots || []).find((l) => l.id === lotId);
      return lot ? (parseFloat(lot.qty) || 0) : 0;
    }
    return DB.roundQty(p.stock);
  }
  function lotRows(p) {
    const lots = p.lots || [];
    if (!lots.length) {
      const k = p.id + "|";
      const val = scCounts.has(k) ? scCounts.get(k) : DB.roundQty(p.stock);
      return `<tr data-pid="${p.id}" data-lot="">
      <td class="cb"><input type="checkbox" class="sc-check" data-id="${p.id}" data-lot="" ${scSel.has(k) ? "checked" : ""}></td>
      <td><span class="pname">${esc(p.name)}</span><br><span class="psub">${esc(p.code)} · ${esc(p.unit)}</span></td>
      <td class="num" data-sys="${DB.roundQty(p.stock)}">${DB.roundQty(p.stock)} ${esc(p.unit)}</td>
      <td class="num"><input type="number" class="mini-input sc-counted" data-id="${p.id}" data-lot="" min="0" step="${compQtyStep(p.unit).step}" value="${val}" style="width:80px;text-align:right"></td>
      <td class="num sc-diff" data-id="${p.id}" data-lot="">0</td>
      <td><button type="button" class="btn btn-outline btn-sm sc-zero" data-id="${p.id}" data-lot="">Hết hàng</button></td>
    </tr>`;
    }
    const head = `<tr class="sc-prod" data-pid="${p.id}"><td></td><td colspan="5"><span class="pname">${esc(p.name)}</span> <span class="psub">${esc(p.code)} · ${esc(p.unit)} · tồn tổng ${p.stock}</span></td></tr>`;
    return head + lots.map((l) => {
      const k = p.id + "|" + l.id;
      const val = scCounts.has(k) ? scCounts.get(k) : l.qty;
      return `<tr class="sc-lot" data-pid="${p.id}" data-lot="${l.id}">
      <td class="cb"><input type="checkbox" class="sc-check" data-id="${p.id}" data-lot="${l.id}" ${scSel.has(k) ? "checked" : ""}></td>
      <td>↳ <b>${esc(l.code)}</b><br><span class="psub">HSD: ${l.expiryDate ? dLabel(l.expiryDate) : "không có"}</span></td>
      <td class="num" data-sys="${l.qty}">${l.qty} ${esc(p.unit)}</td>
      <td class="num"><input type="number" class="mini-input sc-counted" data-id="${p.id}" data-lot="${l.id}" min="0" step="${compQtyStep(p.unit).step}" value="${val}" style="width:80px;text-align:right"></td>
      <td class="num sc-diff" data-id="${p.id}" data-lot="${l.id}">0</td>
      <td><button type="button" class="btn btn-outline btn-sm sc-zero" data-id="${p.id}" data-lot="${l.id}">Hết hàng</button></td>
    </tr>`;
    }).join("");
  }
  function drawRows() {
    const q = $("#scSearch", card).value;
    const onlyStock = $("#scOnlyStock", card).checked;
    const catName = {};
    db.categories.forEach((c) => { catName[c.id] = c.name; });
    const list = db.products.filter((p) =>
      !p.isBundle &&
      (!scCat || p.categoryId === scCat) &&
      (!onlyStock || (p.stock || 0) > 0) &&
      matchKeywords([p.name, p.code, catName[p.categoryId], ...((p.lots || []).map((l) => l.code))], q));
    $("#scTable", card).innerHTML = list.map(lotRows).join("") || `<tr><td colspan="6" class="muted" style="text-align:center;padding:20px">Không có mặt hàng nào khớp.</td></tr>`;
    // Đồng bộ ô "Chọn tất cả": chỉ tích khi mọi dòng đang hiện đều đã tích.
    const boxes = $$(".sc-check", card);
    $("#scCheckAll", card).checked = boxes.length > 0 && boxes.every((cb) => cb.checked);
    updateSummary();
  }
  function updateSummary() {
    // Cập nhật cột chênh lệch cho các dòng đang hiển thị trên DOM.
    $$(".sc-check:checked", card).forEach((cb) => {
      const row = cb.closest("tr");
      const sys = parseFloat(row.querySelector("[data-sys]").dataset.sys) || 0;
      const raw = parseFloat(row.querySelector(".sc-counted").value);
      const counted = isNaN(raw) ? 0 : Math.max(0, raw);
      const d = Math.round((counted - sys) * 100) / 100;
      const cell = row.querySelector(".sc-diff");
      cell.textContent = (d > 0 ? "+" : "") + d;
      cell.style.color = d === 0 ? "inherit" : d > 0 ? "var(--green)" : "var(--red)";
    });
    $$(".sc-check:not(:checked)", card).forEach((cb) => {
      const row = cb.closest("tr");
      const cell = row.querySelector(".sc-diff");
      cell.textContent = "—"; cell.style.color = "inherit";
    });
    // Tổng hợp trên toàn bộ scSel (bao gồm cả dòng đang bị ẩn do bộ lọc/tìm kiếm).
    let n = 0, diff = 0;
    for (const key of scSel) {
      const sep = key.indexOf("|");
      const pid = key.slice(0, sep);
      const lotId = key.slice(sep + 1);
      const sys = getSysQty(pid, lotId);
      const counted = Math.max(0, scCounts.has(key) ? scCounts.get(key) : sys);
      n++;
      diff += Math.round((counted - sys) * 100) / 100;
    }
    $("#scSummary", card).textContent = `Đã chọn ${n} dòng kiểm · Tổng chênh lệch: ${diff > 0 ? "+" : ""}${Math.round(diff * 100) / 100} (đơn vị tính từng mặt hàng)`;
  }
  drawRows();
  $("#scSearch", card).addEventListener("input", drawRows);
  $("#scOnlyStock", card).addEventListener("change", drawRows);
  $("#scCategoryFilter", card).addEventListener("change", (e) => { scCat = e.target.value; drawRows(); });
  $("#scCheckAll", card).addEventListener("change", (e) => {
    $$(".sc-check", card).forEach((cb) => {
      cb.checked = e.target.checked;
      const key = cb.dataset.id + "|" + (cb.dataset.lot || "");
      e.target.checked ? scSel.add(key) : scSel.delete(key);
    });
    updateSummary();
  });
  $("#scTable", card).addEventListener("input", (e) => {
    if (!e.target.classList.contains("sc-counted")) return;
    const key = e.target.dataset.id + "|" + (e.target.dataset.lot || "");
    const raw = parseFloat(e.target.value);
    const v = isNaN(raw) ? 0 : Math.max(0, raw);
    scCounts.set(key, v);
    updateSummary();
  });
  $("#scTable", card).addEventListener("change", (e) => {
    if (!e.target.classList.contains("sc-check")) return;
    const key = e.target.dataset.id + "|" + (e.target.dataset.lot || "");
    e.target.checked ? scSel.add(key) : scSel.delete(key);
    const boxes = $$(".sc-check", card);
    $("#scCheckAll", card).checked = boxes.length > 0 && boxes.every((cb) => cb.checked);
    updateSummary();
  });
  $("#scTable", card).addEventListener("click", (e) => {
    const z = e.target.closest(".sc-zero");
    if (!z) return;
    const row = z.closest("tr");
    const input = row.querySelector(".sc-counted");
    input.value = 0;
    const cb = row.querySelector(".sc-check");
    cb.checked = true;
    const key = cb.dataset.id + "|" + (cb.dataset.lot || "");
    scSel.add(key);
    scCounts.set(key, 0);
    updateSummary();
  });
  $("#scCancel", card).onclick = () => closeModal();
  $("#scSave", card).onclick = async () => {
    if (scSaving) return;
    const items = [];
    let changed = 0;
    const updates = []; // lưu danh sách thay đổi dự kiến, chỉ áp dụng khi bắt đầu ghi
    // Duyệt toàn bộ scSel trong bộ nhớ để không bỏ sót mặt hàng đã chọn ở nhóm/bộ lọc khác.
    for (const key of scSel) {
      const sep = key.indexOf("|");
      const pid = key.slice(0, sep);
      const lotId = key.slice(sep + 1);
      const p = db.products.find((x) => x.id === pid);
      if (!p) continue;
      const sys = getSysQty(pid, lotId);
      const raw = scCounts.has(key) ? scCounts.get(key) : sys;
      const counted = DB.roundQty(Math.max(0, Number(raw) || 0));
      if (lotId) {
        const lot = (p.lots || []).find((l) => l.id === lotId);
        if (!lot) continue;
        items.push({ productId: p.id, name: p.name, unit: p.unit, lotId, lotCode: lot.code, expiryDate: lot.expiryDate || null, systemQty: sys, countedQty: counted, diff: Math.round((counted - sys) * 100) / 100 });
        if (counted !== sys) { updates.push({ p, lot, counted }); changed++; }
      } else {
        items.push({ productId: p.id, name: p.name, unit: p.unit, lotId: "", lotCode: "", expiryDate: p.expiryDate || null, systemQty: sys, countedQty: counted, diff: Math.round((counted - sys) * 100) / 100 });
        if (counted !== sys) { updates.push({ p, lot: null, counted }); changed++; }
      }
    }
    if (!items.length) { notify("Chưa chọn mặt hàng nào để kiểm."); return; }
    scSaving = true;
    const saveBtn = $("#scSave", card);
    const cancelBtn = $("#scCancel", card);
    const oldSaveText = saveBtn ? saveBtn.textContent : "";
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = "Đang lưu…"; }
    if (cancelBtn) cancelBtn.disabled = true;
    try {
      const touched = new Map();
      for (const u of updates) {
        if (u.lot) u.lot.qty = u.counted;
        else u.p.stock = u.counted;
        touched.set(u.p.id, u.p);
      }
      for (const p of touched.values()) { DB.recalcStock(p); await DB.put("products", p); }
      const totalDiff = items.reduce((s, it) => s + it.diff, 0);
      const rec = {
        id: DB.uid("kk"), code: "KK" + Date.now().toString().slice(-6),
        date: todayStr(), time: new Date().toISOString(),
        items, totalDiff, createdBy: Auth.me() ? Auth.me().username : "",
      };
      await DB.put("stockChecks", rec);
      DB.logActivity(`Kiểm kho ${rec.code}: ${items.length} dòng kiểm, ${changed} dòng đổi số lượng`, totalDiff, "📋");
      closeModal();
      renderProducts();
      notify(`Đã lưu bản kiểm kho ${rec.code}.\nĐã kiểm ${items.length} dòng, ${changed} dòng thay đổi số lượng.`);
    } catch (err) {
      console.error("Lưu kiểm kho thất bại:", err);
      notify(`Lưu kiểm kho chưa xong (${(err && err.message) || "lỗi không rõ"}). Kiểm tra mạng rồi thử lại.`);
    } finally {
      scSaving = false;
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = oldSaveText; }
      if (cancelBtn) cancelBtn.disabled = false;
    }
  };
}
$("#stockCheckBtn").addEventListener("click", openStockCheck);
