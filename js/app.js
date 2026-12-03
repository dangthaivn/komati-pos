/* KOMATI — logic chính: điều hướng, dashboard, hàng hóa, đơn hàng. */
// Phiên bản app — tăng cùng với CACHE trong sw.js sau MỖI lần deploy.
// Hiện ở màn hình đăng nhập và trong menu "Khác" để biết mình đang dùng bản nào.
const APP_VERSION = "v99";
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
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
  // Mở app từ thông báo đẩy: vào thẳng tab Đơn hàng.
  if (window.location.hash === "#orders") {
    showView("orders");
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
    if (!me || me.role !== "Quản trị") return;
    if (!("Notification" in window) || !("serviceWorker" in navigator)) return;
    if (typeof firebase === "undefined" || !firebase.messaging) return;
    if (!window.FCM_VAPID_KEY || window.FCM_VAPID_KEY.indexOf("CHƯA CÓ") === 0) return;
    if (!DB.isFirebase()) return;
    if (Notification.permission === "denied") return;
    if (Notification.permission === "default") {
      if (localStorage.getItem("komati_push_declined")) return;
      const ok = await confirmBox(
        "Bật thông báo đơn hàng mới?",
        "Khi nhân viên bán 1 đơn trên máy tính, điện thoại của Sếp sẽ báo lên màn hình khóa.",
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
    // App đang mở: đơn mới tới thì hiện thông báo trong app + tải lại danh sách.
    messaging.onMessage(async (payload) => {
      const n = payload.notification || {};
      notify(`${n.title || "Đơn hàng mới"}${n.body ? "\n" + n.body : ""}`);
      try {
        await DB.reload();
        if (currentView === "orders") renderOrders();
        else if (currentView === "dashboard") renderDashboard();
      } catch (e) { /* dữ liệu cũ vẫn hiện, Sếp bấm Làm mới là được */ }
    });
  } catch (e) { console.warn("Không bật được thông báo đẩy:", e); }
}
$("#logoutBtn").addEventListener("click", () => { Auth.logout(); location.reload(); });
function applyPermissions() {
  const map = { dashboard: "dashboard", products: "products", orders: "orders", customers: "customers", employees: "employees", cashbook: "cashbook", print: "print", pos: "pos" };
  $$(".nav-tab, .bn-tab").forEach((b) => {
    const v = b.dataset.view;
    if (v === "more") return;
    if (map[v] && !Auth.can(map[v])) b.style.display = "none"; else b.style.display = "";
  });
}

/* ---------- Điều hướng ---------- */
function showView(name) {
  if (name === "more") { openMoreMenu(); return; }
  const permMap = { dashboard: "dashboard", products: "products", orders: "orders", customers: "customers", employees: "employees", cashbook: "cashbook", print: "print", pos: "pos" };
  if (permMap[name] && !Auth.can(permMap[name])) { notify("Tài khoản này không có quyền xem mục này."); return; }
  currentView = name;
  $$(".view").forEach((v) => (v.hidden = v.id !== "view-" + name));
  $$(".nav-tab").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  $$(".bn-tab").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  ({ dashboard: renderDashboard, products: renderProducts, orders: renderOrders, customers: renderCustomers, employees: renderEmployees, cashbook: renderCashbook, print: renderPrintSettings, pos: renderPOS }[name] || (() => {}))();
  // Vào tab Bán hàng trên điện thoại: chỉ hiện phần tìm kiếm hàng hóa.
  if (name === "pos" && typeof setPosMobileView === "function") setPosMobileView("pick");
  window.scrollTo({ top: 0 });
}
$("#topnav").addEventListener("click", (e) => { const b = e.target.closest(".nav-tab"); if (b) showView(b.dataset.view); });
$("#bottomnav").addEventListener("click", (e) => { const b = e.target.closest(".bn-tab"); if (b) showView(b.dataset.view); });
$("#posBtn").addEventListener("click", () => showView("pos"));
function openMoreMenu() {
  const items = [["employees", "👥 Nhân viên"], ["cashbook", "💰 Sổ quỹ"], ["print", "🖨️ In ấn"]];
  const card = openModal(`<h3>Mục khác</h3><div style="display:grid;gap:8px;margin-top:12px">
    ${items.filter(([v]) => Auth.can(v)).map(([v, l]) => `<button class="btn btn-outline" data-go="${v}" type="button" style="text-align:left">${l}</button>`).join("")}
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
// két chỉ nhận tiền hàng; các đơn khác két/bank nhận đủ tổng tiền.
function cashInOf(o) { const s = orderStats(o); if (o.payment === "cod") return o.codMethod === "transfer" ? 0 : s.goods; return s.revenue; }
// Tiền vào ngân hàng theo đơn: đơn Chuyển khoản nhận đủ tổng; đơn COD mà
// shipper trả bằng chuyển khoản thì ngân hàng chỉ nhận tiền hàng (shipper
// giữ phí ship). Đơn COD trả tiền mặt thì 0 (tiền vào két, xem cashInOf).
function transferInOf(o) { const s = orderStats(o); if (o.payment === "transfer") return s.revenue; if (o.payment === "cod" && o.codMethod === "transfer") return s.goods; return 0; }
// Nhãn hình thức thanh toán của 1 đơn (dùng ở chi tiết đơn, hóa đơn in):
// COD thì ghi rõ shipper trả bằng tiền mặt hay chuyển khoản.
const payLabelOrder = (o) => o.payment === "cod" && o.codMethod === "transfer" ? "COD (Chuyển khoản)" : payLabel(o.payment);
// Nhãn hình thức thanh toán (dùng ở danh sách đơn, chi tiết đơn, hóa đơn in).
const payLabel = (p) => p === "cash" ? "Tiền mặt" : p === "transfer" ? "Chuyển khoản" : p === "cod" ? "COD" : "Ghi nợ";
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
  let html = "";
  for (let d = 1; d <= daysInMonth; d++) {
    const key = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const v = byDay[key] || 0;
    html += `<div class="bar-col"><span class="bar-val">${v ? (v >= 1e6 ? (v / 1e6).toFixed(1) + "tr" : Math.round(v / 1000) + "k") : ""}</span>
      <div class="bar" style="height:${Math.max(1.5, (v / max) * 70)}%"></div><span class="bar-lab">${d % 5 === 0 ? d : ""}</span></div>`;
  }
  $("#revChart").innerHTML = html;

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
  $("#activityFeed").innerHTML = sortedActivity.slice(0, 12).map((a) =>
    `<div class="activity-item"><span class="ico">${a.icon}</span><div><div>${esc(a.text)}</div>
    <div class="time">${new Date(a.time).toLocaleString("vi-VN")}</div></div>
    ${a.amount != null ? `<span class="amt">${fmt(a.amount)}đ</span>` : ""}</div>`).join("")
    || `<p class="muted">Chưa có hoạt động nào.</p>`;
  // Số trên chuông theo cảnh báo HSD hiện tại (tồn kho đổi thì số đổi theo).
  updateNotifBadge();
}
$("#periodSelect").addEventListener("change", (e) => {
  $("#periodDate").hidden = e.target.value !== "custom";
  if (e.target.value !== "custom") renderDashboard();
});
$("#periodDate").addEventListener("change", () => renderDashboard());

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
  return db.products.filter((p) =>
    (!cat || p.categoryId === cat) &&
    matchKeywords([p.name, p.code, catName[p.categoryId]], q));
}
function renderProducts() {
  const db = DB.get();
  const sel = $("#productCategoryFilter");
  const cur = sel.value;
  sel.innerHTML = `<option value="">Tất cả nhóm hàng</option>` + db.categories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("");
  sel.value = cur;
  const list = filteredProducts();
  $("#productCount").textContent = `${list.length} mặt hàng · Tổng tồn: ${fmt(list.reduce((s, p) => s + p.stock * p.costPrice, 0))}đ (theo giá vốn)`;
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
    return `<tr>
      <td class="cb"><input type="checkbox" class="row-check" data-id="${p.id}" ${productSel.has(p.id) ? "checked" : ""}></td>
      <td>${esc(p.code)}</td>
      <td><div style="display:flex;gap:8px;align-items:center"><span class="thumb">${p.image ? `<img src="${p.image}" alt="">` : "🖼️"}</span>
        <span><span class="pname">${esc(p.name)}</span>${p.isBundle ? ` <span class="badge badge-blue">Combo</span>` : ""}<br><span class="psub">${esc(p.unit)}${p.units.length ? " · +" + p.units.map((u) => u.name).join(", ") : ""}${p.isBundle ? " · chọn thành phần lúc bán" : ""}</span></span></div></td>
      <td>${esc(cat ? cat.name : "")}</td>
      <td class="num">${fmt(p.price)}</td><td class="num">${p.isBundle ? `<span class="muted">—</span>` : fmt(p.costPrice)}</td>
      <td class="num">${p.isBundle ? `<span class="badge badge-blue">Combo</span>` : `${DB.roundQty(p.stock)} ${esc(p.unit)}`}</td>
      <td>${p.expiryDate ? `<span class="badge ${isExp ? (isExp.daysLeft < 0 ? "badge-red" : "badge-amber") : "badge-green"}">${dLabel(p.expiryDate)}${isExp ? " · " + expiryLabel(isExp.daysLeft) : ""}</span>` : `<span class="muted">—</span>`}</td>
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
        <span style="display:flex;gap:6px"><select name="categoryId" style="flex:1">${db.categories.map((c) => `<option value="${c.id}" ${p?.categoryId === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>
        <button type="button" class="btn btn-outline" id="addCategoryBtn" title="Thêm nhóm mới">+</button></span>
      </label>
    </div>
    <div id="pfDupWarn"></div>
    <label>Tên hàng<input name="name" type="text" required value="${esc(p?.name || "")}"></label>
    <label class="check"><input name="isBundle" type="checkbox" ${p?.isBundle ? "checked" : ""}> Gồm nhiều thành phần (Combo — đóng gói)</label>
    <p class="muted" style="margin:2px 0 8px">Giỏ quà làm theo đơn: không có tồn riêng, thành phần chọn lúc bán. Tick vào sẽ bỏ tồn kho/lô cũ.</p>
    <label>Ảnh hàng hóa
      <span class="file-row"><input type="file" id="productImageInput" accept="image/*" hidden>
      <button type="button" class="btn btn-outline" id="productImageBtn">Chọn ảnh</button>
      <span id="productImageName" class="muted">${p?.image ? "Đã có ảnh" : "Chưa có ảnh"}</span></span>
      <input type="hidden" name="image" value="">
    </label>
    <div id="productImagePrev" style="margin-top:6px"></div>
    <div class="form-row">
      <label>Giá vốn<input name="costPrice" type="text" inputmode="numeric" required value="${p?.costPrice != null ? fmt(p.costPrice) : ""}"></label>
      <label>Giá bán<input name="price" type="text" inputmode="numeric" required value="${p?.price != null ? fmt(p.price) : ""}"></label>
    </div>
    <div class="form-row">
      <label>Đơn vị tính cơ bản<input name="unit" type="text" required value="${esc(p?.unit || "Cái")}"></label>
      <label>Tồn kho hiện tại<input name="stock" type="number" min="0" step="${compQtyStep(p?.unit || "Cái").step}" value="${p?.stock ?? 0}"></label>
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
        <label>Số lượng<input id="pfLotQty" type="number" min="0" step="${compQtyStep(p?.unit || "Cái").step}"></label>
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
function openProductForm(p) {
  const card = openModal(productFormHTML(p), true);
  let imageData = p?.image || "";
  // Xem trước ảnh + nút ✕ để xóa ảnh (tải nhầm thì bấm ✕ rồi chọn ảnh
  // mới). Khung xem trước đặt ngoài <label> để bấm ✕ không vô tình mở
  // lại hộp chọn file.
  function drawImagePreview() {
    $("#productImagePrev", card).innerHTML = imageData
      ? `<span class="pf-img-prev"><img src="${esc(imageData)}" alt="Ảnh hàng hóa"><button type="button" id="productImageRemove" title="Xóa ảnh">✕</button></span>`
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
  // --- Đơn vị tính phụ: 3 ô Tên gọi / Số lượng / Số tiền (tiền tự nhân) ---
  let formUnits = (p?.units || []).map((u) => ({ ...u }));
  const basePrice = () => readMoneyField(card.querySelector('[name="price"]'));
  function drawUnits() {
    const baseUnit = unitVal();
    $("#pfUnits", card).innerHTML = formUnits.map((u, i) => `<div class="unit-row">
      <input type="text" class="pu-name" data-i="${i}" placeholder="Tên gọi (VD: Thùng)" value="${esc(u.name)}">
      <span class="unit-qty-wrap"><input type="number" class="pu-factor" data-i="${i}" min="0" step="${compQtyStep(baseUnit).step}" placeholder="SL" value="${u.factor ?? ""}"><span class="unit-label">${esc(baseUnit)}</span></span>
      <input type="text" class="pu-price" data-i="${i}" readonly value="${fmt(Math.round((basePrice() || 0) * (parseFloat(u.factor) || 0)))}">
      <button type="button" class="btn btn-ghost btn-sm" data-unitrm="${i}" style="color:var(--red)">✕</button>
    </div>`).join("") || `<p class="muted">Chưa có đơn vị phụ.</p>`;
  }
  function syncUnitPrices() {
    // Giá đơn vị phụ = giá bán × số lượng (tự nhân).
    formUnits.forEach((u, i) => {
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
    const fc = e.target.closest(".pu-factor");
    if (fc) {
      const u = formUnits[+fc.dataset.i];
      u.factor = parseFloat(fc.value) || 0;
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
    if (b) b.onclick = () => { closeModal(); openProductForm(dup); };
  };
  codeInput.addEventListener("change", showCodeDup);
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
  $("#pfCancel", card).onclick = () => closeModal();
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
      // Số tiền đơn vị phụ tự nhân theo giá bán × số lượng.
      price: Math.round(baseP * (parseFloat(u.factor) || 0)),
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
      // Giữ nguyên thời gian tạo khi sửa; mặt hàng mới thì ghi thời gian tạo
      // để màn hình Bán hàng xếp mới nhất trước.
      if (!p) item.createdAt = new Date().toISOString();
      else if (p.createdAt) item.createdAt = p.createdAt;
      await DB.put("products", item);
      closeModal(); renderProducts();
      notify(`Đã lưu hàng hóa "${item.name}".`);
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

function openStockIn(p) {
  const hasLots = Array.isArray(p.lots) && p.lots.length > 0;
  // Nhập hàng nhanh nhiều lô: mỗi dòng là 1 lô mới (mã lô + số lượng + HSD).
  // Gõ trùng mã lô đã có thì cộng dồn vào lô đó (siApplyStockIn xử lý);
  // để trống mã thì tự sinh "Lô A". Nút "＋ Thêm lô" thêm 1 dòng lô mới.
  const lotRowHTML = () => `<div class="si-lot-row">
    <label>Mã lô<input type="text" class="si-lot-code" placeholder="Để trống = tự sinh (Lô A…)"></label>
    <label>Số lượng<input type="number" class="si-lot-qty" min="0" step="${compQtyStep(p.unit).step}"></label>
    <label>Hạn sử dụng<input type="date" class="si-lot-exp"></label>
    <button type="button" class="btn btn-ghost btn-sm si-lot-rm" style="color:var(--red)" title="Bỏ lô này">✕</button>
  </div>`;
  const card = openModal(`<h3>Nhập hàng nhanh — ${esc(p.name)}</h3>
    <form id="stockInForm" novalidate>
      ${hasLots ? `<div style="margin-bottom:10px"><label style="font-weight:700">Lô đang có</label>
      <table class="tbl" style="min-width:0;margin-top:4px"><thead><tr><th>Mã lô</th><th>Hạn sử dụng</th><th class="num">Tồn</th></tr></thead>
      <tbody>${p.lots.map((l) => `<tr><td>${esc(l.code)}</td><td>${l.expiryDate ? dLabel(l.expiryDate) : "—"}</td><td class="num">${DB.roundQty(l.qty)} ${esc(p.unit)}</td></tr>`).join("")}</tbody></table></div>` : ""}
      <label>Giá nhập mỗi ${esc(p.unit)}<input name="cost" type="text" inputmode="numeric" value="${fmt(p.costPrice || 0)}"></label>
      <label style="font-weight:700;margin-top:8px">Lô nhập mới</label>
      <div id="siLotRows">${lotRowHTML()}</div>
      <button type="button" class="btn btn-outline btn-sm" id="siAddLot" style="margin-top:2px">＋ Thêm lô</button>
      <label style="margin-top:8px">Ghi chú<input name="note" type="text" placeholder="VD: Nhập từ nhà cung cấp…"></label>
      <p class="muted">Chỉ tăng tồn kho và ghi nhận giá nhập, hạn sử dụng — không ghi phiếu chi vào Sổ quỹ.</p>
      <div class="modal-actions"><button type="button" class="btn btn-outline" id="siCancel">Hủy</button>
      <button type="submit" class="btn btn-primary">Nhập kho</button></div>
    </form>`);
  $("#siCancel", card).onclick = () => closeModal();
  card.querySelector('[name="cost"]').addEventListener("input", (e) => fmtMoneyField(e.target));
  $("#siAddLot", card).onclick = () => {
    $("#siLotRows", card).insertAdjacentHTML("beforeend", lotRowHTML());
    const rows = card.querySelectorAll(".si-lot-row");
    const last = rows[rows.length - 1];
    const qtyInp = last.querySelector(".si-lot-qty");
    if (qtyInp) qtyInp.focus();
  };
  $("#siLotRows", card).addEventListener("click", (e) => {
    const rm = e.target.closest(".si-lot-rm");
    if (!rm) return;
    const rows = card.querySelectorAll(".si-lot-row");
    if (rows.length <= 1) { notify("Phiếu nhập cần ít nhất 1 lô."); return; }
    rm.closest(".si-lot-row").remove();
  });
  $("#stockInForm", card).onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const cost = readMoneyField(card.querySelector('[name="cost"]'));
    const note = fd.get("note") || "";
    // Đọc từng dòng lô từ form (không giữ state riêng để khỏi lệch).
    const rows = [...card.querySelectorAll(".si-lot-row")].map((row) => ({
      code: row.querySelector(".si-lot-code").value.trim(),
      qty: parseFloat(row.querySelector(".si-lot-qty").value) || 0,
      expiry: row.querySelector(".si-lot-exp").value || null,
    }));
    // Dòng trống hoàn toàn thì bỏ qua; dòng đã gõ mã/HSD mà thiếu số lượng
    // thì chặn lại để nhập đủ (lô không có số lượng thì không lưu được).
    const usable = [];
    for (const r of rows) {
      if (!r.code && !r.expiry && !(r.qty > 0)) continue;
      if (!(r.qty > 0)) { notify("Nhập số lượng lô."); return; }
      usable.push(r);
    }
    if (!usable.length) { notify("Nhập số lượng lớn hơn 0."); return; }
    let totalQty = 0;
    for (const r of usable) {
      const lotCode = siApplyStockIn(p, r.qty, r.expiry, r.code || null);
      totalQty += r.qty;
      await DB.put("stockIns", { id: DB.uid("si"), productId: p.id, name: p.name, qty: r.qty, cost, lotCode: lotCode || "", expiryDate: r.expiry, date: todayStr(), time: new Date().toISOString(), note });
    }
    await DB.put("products", p);
    DB.logActivity(`Nhập kho ${totalQty} ${p.unit} ${p.name}`, totalQty * cost, "📥");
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

function openStockInVoucher() {
  const db = DB.get();
  const lines = []; // {productId, unit, qty, cost, expiry}
  // Gợi ý đơn vị đã dùng trong cửa hàng cho ô đơn vị (gõ tay vẫn được).
  const unitOptions = [...new Set(db.products.map((p) => String(p.unit || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi"));
  const card = openModal(`<h3>📥 Nhập hàng — Phiếu nhập mới</h3>
    <input id="siSearch" type="text" placeholder="Tìm theo mã, tên hàng…" autocomplete="off" style="width:100%">
    <datalist id="siUnitList">${unitOptions.map((u) => `<option value="${esc(u)}">`).join("")}</datalist>
    <div id="siResults"></div>
    <div style="margin-top:12px">
      <div id="siEmpty" class="muted" style="text-align:center;padding:18px;border:1px dashed var(--line);border-radius:10px">Chưa có mặt hàng nào — tìm ở trên rồi bấm vào mặt hàng để thêm vào phiếu.</div>
      <div id="siList"></div>
    </div>
    <label style="margin-top:12px">Ghi chú<input id="siNote" type="text" placeholder="VD: Nhập từ nhà cung cấp…"></label>
    <div id="siCancelConfirm" style="display:none;margin-top:10px;padding:10px 12px;border:1px solid var(--red);border-radius:10px;background:#fef2f2;align-items:center;gap:8px;flex-wrap:wrap">
      <span id="siCancelConfirmText" style="flex:1;color:#991b1b">Phiếu đang có mặt hàng chưa lưu. Bỏ phiếu này?</span>
      <button type="button" class="btn btn-outline btn-sm" id="siCancelKeep">Tiếp tục nhập</button>
      <button type="button" class="btn btn-danger btn-sm" id="siCancelDrop">Bỏ phiếu</button>
    </div>
    <div class="modal-actions" style="align-items:center">
      <span id="siTotals" class="muted" style="margin-right:auto">0 mặt hàng · Tổng tiền: 0đ</span>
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
    totalsEl.textContent = `${lines.length} mặt hàng · Tổng tiền: ${fmt(siVoucherTotals(lines))}đ`;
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
          <span class="si-name"><b>${esc(p.name)}</b><br><span class="muted">${esc(p.code)} · ${esc(p.unit)} · Tồn hiện tại: ${DB.roundQty(p.stock || 0)}</span></span>
          <label>Đơn vị<input type="text" class="si-unit" list="siUnitList" value="${esc(l.unit || p.unit)}"></label>
          <label>Số lượng<input type="number" class="si-qty" min="0" step="${compQtyStep(l.unit || p.unit).step}" value="${l.qty}"></label>
          <label>Giá nhập<input type="text" inputmode="numeric" class="si-cost" value="${fmt(l.cost)}"></label>
          <span class="si-amt num">${fmt(l.qty * l.cost)}đ</span>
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
  $("#siSave", card).onclick = async () => {
    if (!lines.length) { notify("Chưa có mặt hàng nào trong phiếu."); return; }
    // Chụp lại phiếu lúc bấm Lưu: lưu theo bản chụp này để nhân viên sửa
    // hay xóa dòng trong lúc đang lưu cũng không làm lệch phiếu.
    const toSave = lines.map((l) => ({ ...l }));
    for (const l of toSave) {
      const p = findProduct(l.productId);
      if (!p) continue;
      const err = siValidateLine(p, l);
      if (err) { notify(err); return; }
    }
    const total = siVoucherTotals(toSave);
    const code = "PN" + Date.now().toString().slice(-6);
    const note = $("#siNote", card).value.trim();
    const changedUnits = [];
    // Phiếu nhiều mặt hàng thì mỗi dòng là 2 lần ghi Firestore nên có thể
    // mất vài giây: khóa nút Lưu/Hủy, hiện "Đang lưu…" kèm tiến trình để
    // admin biết app vẫn đang lưu (và không bấm Lưu 2 lần).
    const saveBtn = $("#siSave", card);
    const cancelBtn = $("#siCancel", card);
    saveBtn.disabled = true; cancelBtn.disabled = true;
    const setProgress = (i) => {
      saveBtn.textContent = toSave.length > 1 ? `Đang lưu… ${i}/${toSave.length}` : "Đang lưu…";
      totalsEl.textContent = `Đang lưu… ${i}/${toSave.length} mặt hàng`;
    };
    setProgress(0);
    try {
      let done = 0;
      for (const l of toSave) {
        const p = findProduct(l.productId);
        if (!p) continue;
        // Sửa đơn vị ngay lúc nhập: đơn vị mới ghi đè lên mặt hàng.
        const newUnit = String(l.unit || "").trim();
        if (newUnit && newUnit !== p.unit) {
          changedUnits.push(`${p.name} (${p.unit} → ${newUnit})`);
          p.unit = newUnit;
        }
        // Chỉ ghi lô/HSD khi đã tích "Hàng có HSD"; không tích thì nhập
        // thường (cộng vào lô không HSD hoặc tồn thẳng như trước).
        const lotCode = siApplyStockIn(p, l.qty, l.hasHSD ? (l.expiry || null) : null, l.hasHSD ? (l.lot || "").trim() : "");
        await DB.put("products", p);
        await DB.put("stockIns", { id: DB.uid("si"), voucherCode: code, productId: p.id, name: p.name, unit: newUnit, qty: l.qty, cost: l.cost, lotCode: lotCode || "", expiryDate: l.hasHSD ? (l.expiry || null) : null, date: todayStr(), time: new Date().toISOString(), note });
        done++;
        setProgress(done);
      }
      // Nhập hàng KHÔNG ghi phiếu chi vào Sổ quỹ (hàng mua từ kênh khác) —
      // phiếu chỉ ghi nhận số lượng, giá nhập và hạn sử dụng để bán hàng.
      DB.logActivity(`Nhập kho theo phiếu ${code}: ${toSave.length} mặt hàng`, total, "📥");
      closeModal(); renderProducts();
      notify(`Đã lưu phiếu nhập ${code} - ${fmt(total)}đ${changedUnits.length ? `. Đổi đơn vị: ${changedUnits.slice(0, 3).join("; ")}${changedUnits.length > 3 ? ` và ${changedUnits.length - 3} mặt hàng khác` : ""}` : ""}`);
    } catch (err) {
      // Lưu dở (mất mạng...): mở nút lại để admin thử lại, phiếu vẫn còn.
      saveBtn.disabled = false; cancelBtn.disabled = false;
      saveBtn.textContent = "Lưu phiếu nhập";
      renderTotals();
      notify("Lưu phiếu chưa xong, kiểm tra mạng rồi bấm Lưu lại.");
    }
  };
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
  } catch (err) { fail("không đọc được file. Hãy dùng file Excel theo mẫu của KOMATI."); return; }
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
    const price = parseMoneyCell(priceRaw);
    const cost = parseMoneyCell(col.cost >= 0 ? r[col.cost] : 0);
    const stock = moneyInput(col.stock >= 0 ? r[col.stock] : 0);
    const expiry = parseExpiry(col.expiry >= 0 ? r[col.expiry] : "");
    const image = val(col.image);
    const existing = db.products.find((p) => p.code.toLowerCase() === code.toLowerCase());
    if (existing) {
      existing.name = name; existing.unit = unit; existing.categoryId = cat.id;
      existing.price = price; existing.costPrice = cost; existing.image = image;
      existing.expiryDate = expiry;
      // Chỉ cập nhật tồn kho khi mặt hàng chưa quản lý theo lô (lô quản lý tồn riêng).
      if (!(existing.lots && existing.lots.length)) existing.stock = stock;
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
  return Math.round(neg ? -num : num);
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
  return s;
}

/* ---------- Quản lý Nhóm hàng ---------- */
function openCategoryModal() {
  const db = DB.get();
  const count = (id) => db.products.filter((p) => p.categoryId === id).length;
  openModal(`<h3>🗂 Nhóm hàng</h3>
    <p class="muted">Thêm, đổi tên hoặc xóa nhóm hàng. Nhóm đang có hàng hóa thì không xóa được.</p>
    <div class="toolbar" style="margin-top:10px">
      <input id="catNewName" type="text" placeholder="Tên nhóm hàng mới…" autocomplete="off" style="flex:1">
      <button id="catAddBtn" class="btn btn-primary" type="button">+ Thêm nhóm</button>
    </div>
    <div id="catList">${db.categories.map((c) => `<div class="rank-row"><span>${esc(c.name)} <span class="muted">(${count(c.id)} mặt hàng)</span></span><span style="white-space:nowrap">
      <button class="link-btn" data-act="rename" data-id="${c.id}" type="button">Đổi tên</button>
      <button class="link-btn" data-act="del" data-id="${c.id}" type="button" style="color:var(--red)">Xóa</button></span></div>`).join("") || `<p class="muted">Chưa có nhóm hàng nào.</p>`}</div>
    <div class="modal-actions"><button class="btn btn-ghost" type="button" onclick="closeModal()">Đóng</button></div>`);
  $("#catAddBtn").addEventListener("click", async () => {
    const name = $("#catNewName").value.trim();
    if (!name) { notify("Nhập tên nhóm hàng."); return; }
    if (db.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) { notify(`Nhóm "${name}" đã có rồi.`); return; }
    await DB.put("categories", { id: DB.uid("cat"), name });
    closeModal(); openCategoryModal(); renderProducts();
  });
  $("#catList").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]"); if (!btn) return;
    const c = db.categories.find((x) => x.id === btn.dataset.id); if (!c) return;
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
      ${o.status === "completed" && !staff ? `<button class="link-btn" data-act="return" data-id="${o.id}" type="button" style="color:var(--amber)">Hủy/Trả hàng</button>` : ""}</td></tr>`;
  }).join("");
  updateBulkBar("orders", orderSel, "hóa đơn");
}
// Tải lại đơn hàng từ Firestore (đơn nhân viên bán trên máy tính không tự
// hiện lên điện thoại vì app chỉ tải dữ liệu 1 lần lúc đăng nhập).
async function refreshOrders() {
  const btn = $("#refreshOrdersBtn");
  if (btn) { btn.disabled = true; btn.textContent = "⏳ Đang tải…"; }
  try {
    await DB.reload();
    renderOrders();
    notify("Đã cập nhật danh sách đơn hàng.");
  } catch (e) {
    notify("Không tải được dữ liệu mới. Kiểm tra mạng rồi thử lại.");
  }
  if (btn) { btn.disabled = false; btn.textContent = "⟳ Làm mới"; }
}
$("#refreshOrdersBtn").addEventListener("click", refreshOrders);
// Tải lại khách hàng từ Firestore (khách vừa mua ghi nợ ở máy khác không
// tự hiện lên máy này vì app chỉ tải dữ liệu 1 lần lúc đăng nhập — giống
// nút Làm mới ở tab Đơn hàng và nút Làm mới hàng hóa ở quầy Bán hàng).
async function refreshCustomers() {
  const btn = $("#refreshCustomersBtn");
  if (btn) { btn.disabled = true; btn.textContent = "⏳ Đang tải…"; }
  try {
    await DB.reload();
    renderCustomers();
    notify("Đã cập nhật danh sách khách hàng.");
  } catch (e) {
    notify("Không tải được dữ liệu mới. Kiểm tra mạng rồi thử lại.");
  }
  if (btn) { btn.disabled = false; btn.textContent = "⟳ Tải lại"; }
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
$("#orderPeriodDate").addEventListener("change", () => renderOrders());
$("#orderTable").addEventListener("click", async (e) => {
  const cb = e.target.closest(".row-check");
  if (cb) { cb.checked ? orderSel.add(cb.dataset.id) : orderSel.delete(cb.dataset.id); updateBulkBar("orders", orderSel, "hóa đơn"); return; }
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const o = DB.get().orders.find((x) => x.id === btn.dataset.id);
  if (!o) return;
  if (btn.dataset.act === "view") openOrderDetail(o);
  if (btn.dataset.act === "return") {
    if (await confirmBox("Hủy / Trả hàng", `Hủy hóa đơn ${o.code} và trả lại hàng vào kho? Số tiền đã thu sẽ được hoàn lại.`)) {
      await returnOrder(o); renderOrders();
    }
  }
});
$("#checkAllOrders").addEventListener("change", (e) => {
  const kind = $("#orderPeriodSelect").value;
  const { from, to } = periodRange(kind, $("#orderPeriodDate").value);
  orderSel = new Set(e.target.checked ? DB.get().orders.filter((o) => inRange(o.date, from, to)).map((o) => o.id) : []);
  renderOrders();
});
$("#bulkDeleteOrders").addEventListener("click", async () => {
  if (!orderSel.size) return;
  if (await confirmBox("Xóa hóa đơn", `Xóa ${orderSel.size} hóa đơn đã chọn? Hàng của hóa đơn đã hoàn thành sẽ được trả lại kho, tiền đã thu sẽ được hoàn lại.`)) {
    for (const id of [...orderSel]) {
      const o = DB.get().orders.find((x) => x.id === id);
      if (o && o.status === "completed") await reverseOrderEffects(o);
      await DB.remove("orders", id);
      if (o) DB.logActivity(`Xóa hóa đơn ${o.code}`, orderStats(o).revenue, "🗑️");
    }
    orderSel.clear(); renderOrders();
  }
});
function openOrderDetail(o) {
  const db = DB.get();
  const s = orderStats(o);
  const staff = isStaffUser();
  const card = openModal(`<h3>Hóa đơn ${esc(o.code)}</h3>
    <p class="muted">${dLabel(o.date)} · ${esc(o.customerName || "Khách lẻ")} · ${payLabelOrder(o)} · ${o.status === "completed" ? "Hoàn thành" : o.status === "returned" ? "Đã trả hàng" : "Đã hủy"}</p>
    <table class="tbl" style="min-width:0"><thead><tr><th>Sản phẩm</th><th class="num">SL</th><th class="num">Đơn giá</th><th class="num">Thành tiền</th></tr></thead>
    <tbody>${o.items.map((it) => `<tr><td>${esc(it.name)}${it.lots && it.lots.length ? `<br><span class="psub">${it.lots.map((l) => `Lô ${esc(l.lotCode)}${l.lotExpiry ? ` · HSD ${fmtHSD(l.lotExpiry)}` : ""} × ${fmtQty(l.qty)}`).join("; ")}</span>` : (it.lotCode ? `<br><span class="psub">Lô ${esc(it.lotCode)}${it.lotExpiry ? ` · HSD ${fmtHSD(it.lotExpiry)}` : ""}</span>` : "")}${it.discount ? `<br><span class="psub">Giảm ${fmt(it.discount)}đ</span>` : ""}${it.isBundle && (it.components || []).length ? `<br>${it.components.map((c) => `<span class="psub">↳ ${esc(c.name)} — ${fmtQty(c.qty)} ${esc(c.unit)}</span>`).join("<br>")}` : ""}</td><td class="num">${it.qty} ${esc(it.unit)}</td><td class="num">${fmt(it.price)}</td><td class="num">${fmt(it.price * it.qty - (it.discount || 0))}</td></tr>`).join("")}</tbody></table>
    <div class="pos-summary" style="margin-top:12px">
      <div class="row"><span>Giảm giá hóa đơn</span><span>−${fmt(o.discountValue || 0)}đ</span></div>
      <div class="row"><span>Thu khác (ship)</span><span>${fmt(o.shipping || 0)}đ</span></div>
      <div class="row total"><span>Tổng tiền</span><span>${fmt(s.revenue)}đ</span></div>
    </div>
    ${o.status === "completed" && isAdminUser() ? `<div style="margin-top:12px;padding:10px;border:1px solid var(--line);border-radius:8px">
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
      <button class="btn btn-outline" id="odClose" type="button">Đóng</button>
      <button class="btn btn-outline" id="odPrint" type="button">🖨️ In lại</button>
      ${o.status === "completed" && !staff ? `<button class="btn btn-danger" id="odReturn" type="button">Hủy / Trả hàng</button>` : ""}
    </div>`, true);
  $("#odClose", card).onclick = () => closeModal();
  $("#odPrint", card).onclick = () => { printOrder(o); };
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
  if (o.payment === "cod") {
    // COD: shipper đã ứng tiền hàng và giữ phí ship — hủy/trả thì chỉ
    // hoàn tiền hàng (khách không nhận hàng thì tiền về tay shipper,
    // khách trả lại hàng thì tiền về tay khách; số tiền hoàn đúng bằng
    // số tiền hàng đã nhận nên két luôn khớp). Shipper ứng bằng chuyển
    // khoản thì hoàn từ ngân hàng, ứng tiền mặt thì hoàn từ két.
    const rm = o.codMethod === "transfer" ? "transfer" : "cash";
    await DB.put("cashEntries", { id: DB.uid("pc"), code: "PC" + Date.now().toString().slice(-6), date: todayStr(), time: new Date().toISOString(), type: "out", category: "Hoàn tiền trả hàng", method: rm, amount: s.goods, person: o.customerName || "Khách lẻ", note: `Hoàn tiền hàng ${o.code} (COD${rm === "transfer" ? " - Chuyển khoản" : ""})`, orderId: o.id });
  } else if (o.payment === "cash" || o.payment === "transfer") {
    await DB.put("cashEntries", { id: DB.uid("pc"), code: "PC" + Date.now().toString().slice(-6), date: todayStr(), time: new Date().toISOString(), type: "out", category: "Hoàn tiền trả hàng", amount: s.revenue, person: o.customerName || "Khách lẻ", note: `Hoàn tiền hóa đơn ${o.code}`, orderId: o.id });
  } else if (o.payment === "debt" && o.customerId) {
    const c = db.customers.find((x) => x.id === o.customerId);
    if (c) { c.debt = Math.max(0, (c.debt || 0) - s.revenue); await DB.put("customers", c); }
  }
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
  const db = DB.get();
  const s = orderStats(o);
  const oldPay = o.payment;
  const oldLabel = payLabelOrder(o);
  // Cùng phương thức thì không đổi, trừ khi vẫn là COD mà đổi cách shipper
  // trả (tiền mặt ↔ chuyển khoản) — khi đó vẫn phải ghi lại phiếu bán hàng.
  if (oldPay === newPay && !(newPay === "cod" && (codMethod || "cash") !== (o.codMethod || "cash"))) return;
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
    await DB.put("cashEntries", { id: DB.uid("pc"), code: "PC" + Date.now().toString().slice(-6), date: todayStr(), time: new Date().toISOString(), type: "out", category: "Chi hộ phí ship", method: "cash", amount: s.ship, person: "Shipper", note: `Chi hộ phí ship ${o.code}`, orderId: o.id });
  }
  const cashCode = "PT" + Date.now().toString().slice(-6);
  if (newPay === "cash") {
    await DB.put("cashEntries", { id: DB.uid("pt"), code: cashCode, date: todayStr(), time: new Date().toISOString(), type: "in", category: "Bán hàng", method: "cash", amount: s.revenue, person: o.customerName, note: `Bán hàng ${o.code}`, orderId: o.id });
  } else if (newPay === "transfer") {
    await DB.put("cashEntries", { id: DB.uid("pt"), code: cashCode, date: todayStr(), time: new Date().toISOString(), type: "in", category: "Bán hàng", method: "transfer", amount: s.revenue, person: o.customerName, note: `Bán hàng ${o.code} (Chuyển khoản)`, orderId: o.id });
  } else if (newPay === "cod") {
    // Đổi sang COD: shipper trả tiền hàng bằng tiền mặt (vào két) hay chuyển
    // khoản (vào ngân hàng) thì ghi đúng chỗ đó.
    const cm = codMethod === "transfer" ? "transfer" : "cash";
    o.codMethod = cm;
    await DB.put("cashEntries", { id: DB.uid("pt"), code: cashCode, date: todayStr(), time: new Date().toISOString(), type: "in", category: "Bán hàng", method: cm, amount: s.goods, person: o.customerName, note: `Bán hàng ${o.code} (COD${cm === "transfer" ? " - Chuyển khoản" : ""})`, orderId: o.id });
  } else if (newPay === "debt") {
    await DB.put("cashEntries", { id: DB.uid("pt"), code: cashCode, date: todayStr(), time: new Date().toISOString(), type: "in", category: "Bán hàng ghi nợ", method: "debt", amount: s.revenue, person: o.customerName, note: `Bán hàng ${o.code} (Ghi nợ)`, orderId: o.id });
  }
  o.payment = newPay;
  if (newPay !== "cod") o.codMethod = null;
  await DB.put("orders", o);
  DB.logActivity(`Đổi thanh toán hóa đơn ${o.code}: ${oldLabel} → ${payLabelOrder(o)}`, s.revenue, "💳");
}
async function returnOrder(o) {
  await reverseOrderEffects(o);
  o.status = "returned";
  await DB.put("orders", o);
  DB.logActivity(`Trả hàng hóa đơn ${o.code}`, orderStats(o).revenue, "↩️");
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
// Sắp xếp tab Khách hàng (v48): "all" giữ đúng thứ tự mã như lúc nhập,
// "debtDesc" nợ nhiều lên đầu, "debtAsc" nợ ít lên đầu.
let custSort = "all";
function renderCustomers() {
  const db = DB.get();
  const q = $("#customerSearch").value;
  const list = db.customers.filter((c) => matchKeywords([c.name, c.phone, c.code, c.address], q));
  if (custSort === "debtDesc") list.sort((a, b) => (b.debt || 0) - (a.debt || 0));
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
  const c = DB.get().customers.find((x) => x.id === btn.dataset.id);
  if (!c) return;
  if (btn.dataset.act === "edit") openCustomerForm(c);
  if (btn.dataset.act === "pay") {
    // Lấy số nợ mới nhất từ máy chủ trước khi mở phiếu trả nợ: khách có
    // thể vừa mua ghi nợ ở máy khác mà tab này chưa tải lại, nên số nợ
    // trong bộ nhớ cũ hiện 0đ và nhân viên không trả nợ được.
    btn.disabled = true;
    const oldLabel = btn.textContent;
    btn.textContent = "⏳ Đang tải…";
    try {
      await DB.reload();
      renderCustomers();
    } catch (err) {
      // Mất mạng: vẫn mở phiếu với số liệu hiện có, nhân viên bấm nút
      // "Tải lại" ở đầu tab để cập nhật sau.
    }
    const fresh = DB.get().customers.find((x) => x.id === btn.dataset.id);
    btn.disabled = false;
    btn.textContent = oldLabel;
    if (fresh) openDebtPayment(fresh);
    return;
  }
  if (btn.dataset.act === "del") {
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
  if (!customerSel.size) return;
  if (await confirmBox("Xóa khách hàng", `Xóa ${customerSel.size} khách hàng đã chọn? Các khoản nợ của họ cũng sẽ bị xóa theo.`)) {
    for (const id of [...customerSel]) await DB.remove("customers", id);
    customerSel.clear(); renderCustomers();
  }
});
function openCustomerForm(c) {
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
      code: (fd.get("code") || "").trim() || ("KH" + String(1000000 + db.customers.length + 1)),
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
  $("#debtForm", card).onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const amount = readMoneyField(card.querySelector('[name="amount"]'));
    if (amount <= 0 || amount > (c.debt || 0)) { notify("Số tiền trả không hợp lệ."); return; }
    c.debt = (c.debt || 0) - amount;
    await DB.put("customers", c);
    await DB.put("cashEntries", { id: DB.uid("pt"), code: "PT" + Date.now().toString().slice(-6), date: fd.get("date") || todayStr(), time: new Date().toISOString(), type: "in", category: "Khách trả nợ", method: fd.get("method") || "cash", amount, person: c.name, note: fd.get("note") || `Thu nợ ${c.code}`, customerId: c.id });
    DB.logActivity(`${c.name} trả nợ`, amount, "💵");
    closeModal(); renderCustomers();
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
  } catch (err) { fail("không đọc được file. Hãy dùng file Excel theo mẫu của KOMATI."); return; }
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
function renderEmployees() {
  if (!isAdminUser()) { $("#employeeList").innerHTML = `<p class="muted">Chỉ quản trị viên mới xem và cài đặt tài khoản nhân viên.</p>`; return; }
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
  const emp = DB.get().employees.find((x) => x.id === btn.dataset.id);
  if (!emp) return;
  if (btn.dataset.act === "edit") openEmployeeForm(emp);
  if (btn.dataset.act === "pass") openChangePassword(emp);
  if (btn.dataset.act === "del") {
    if (!isAdminUser()) { notify("Chỉ quản trị viên mới được xóa nhân viên."); return; }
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
            ${Object.keys(Auth.ROLE_PRESETS).map((r) => `<option ${emp?.role === r ? "selected" : ""}>${r}</option>`).join("")}
          </select>
        </label>
        ${pwField(false)}
      </div>` : `${pwField(true)}
      <label>Vai trò
        <select name="role" id="empRole">
          ${Object.keys(Auth.ROLE_PRESETS).map((r) => `<option ${emp?.role === r ? "selected" : ""}>${r}</option>`).join("")}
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
    // Quyền "Quản lý Nhân viên" là của riêng admin — không lưu cho nhân viên.
    let permissions = $$('input[name="perm"]:checked', card).map((cb) => cb.value);
    if (fd.get("role") !== "Quản trị") permissions = permissions.filter((k) => k !== "employees");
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
      const item = { id: DB.uid("emp"), username, name: fd.get("name").trim(), role: fd.get("role"), permissions, phone: "", note: "" };
      await DB.put("employees", item);
      // Chế độ Firebase: tạo luôn tài khoản đăng nhập (username@komati.local)
      // để nhân viên đăng nhập được; chế độ demo thì lưu mật khẩu đã băm.
      if (DB.isFirebase()) {
        const acc = await Auth.createLoginAccount(username, fd.get("password"));
        if (!acc.ok) notify(`Đã lưu hồ sơ nhân viên "${username}" nhưng chưa tạo được tài khoản đăng nhập (${acc.message || "lỗi không rõ"}). Nhân viên chưa đăng nhập được — mở "Đổi mật khẩu" của nhân viên này để tạo lại.`);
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
function cashBeforeAmount(orders, cashEntries, date, resetDate) {
  const afterReset = (d) => !resetDate || d >= resetDate;
  const fromOrders = orders.filter((o) => o.date < date && afterReset(o.date) && o.status === "completed" && (o.payment === "cash" || o.payment === "cod")).reduce((s, o) => s + cashInOf(o), 0);
  const fromEntries = cashEntries.filter((x) => x.date < date && afterReset(x.date) && x.category !== "Bán hàng" && x.category !== "Bán hàng ghi nợ" && entryMethod(x) === "cash").reduce((s, x) => s + (x.type === "in" ? x.amount : -x.amount), 0);
  return fromOrders + fromEntries;
}
function renderCashbook() {
  const db = DB.get();
  const date = $("#cashDate").value || todayStr();
  $("#cashDate").value = date;
  const entries = db.cashEntries.filter((x) => x.date === date);
  const isCash = (x) => entryMethod(x) === "cash";
  const isTransfer = (x) => entryMethod(x) === "transfer";
  // Phiếu "Thu khác" ghi chú "Quỹ đầu ngày" là quỹ mở đầu — chỉ nhập 1 lần
  // duy nhất; cuối ngày giao tiền cho quản lý xong, số thừa trong két sẽ
  // tự thành quỹ đầu ngày của hôm sau. (normHeader lược luôn chữ "đ" nên
  // phải đổi "đ" thành "d" trước khi chuẩn hóa.)
  const normNote = (s) => normHeader(String(s || "").replace(/đ/gi, "d"));
  const isOpeningVoucher = (x) => x.type === "in" && x.category === "Thu khác" && normNote(x.note).includes("quydaungay");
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
  const methodLabel = (x) => x.method === "transfer" ? "Chuyển khoản" : x.method === "debt" ? "Ghi nợ"
    : (x.category === "Bán hàng" && (x.note || "").includes("Chuyển khoản") ? "Chuyển khoản" : x.category === "Bán hàng ghi nợ" ? "Ghi nợ" : "Tiền mặt");
  $("#cashTable").innerHTML = entries.sort((a, b) => (b.time || "").localeCompare(a.time || "")).map((x) => `<tr>
    <td><b>${esc(x.code)}</b></td>
    <td>${dLabel(x.date)} ${x.time ? new Date(x.time).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" }) : ""}</td>
    <td>${esc(x.category)}</td>
    <td>${methodLabel(x)}</td>
    <td>${esc(x.person || "—")}</td>
    <td class="num" style="color:${x.type === "in" ? "var(--green)" : "var(--red)"};font-weight:700">${x.type === "in" ? "+" : "−"}${fmt(x.amount)}</td>
    <td>${isAdminUser() ? `<button class="link-btn" data-del="${x.id}" type="button" style="color:var(--red)">Xóa</button>` : ""}</td></tr>`).join("")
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
$("#cashDate").addEventListener("change", () => renderCashbook());
$("#cashTable").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-del]");
  if (!btn) return;
  // Chỉ quản trị viên mới được xóa phiếu thu / chi (v77-dev): nhân viên
  // có sai sót thì báo quản trị viên xóa giúp — nút Xóa đã ẩn với nhân
  // viên ở trên, đây là lớp chặn thứ hai phòng khi gọi trực tiếp.
  if (!isAdminUser()) { notify("Chỉ quản trị viên mới được xóa phiếu thu / chi. Nhân viên có sai sót thì báo quản trị viên xóa giúp."); return; }
  if (await confirmBox("Xóa phiếu", "Xóa phiếu thu / chi này? Số liệu công nợ khách hàng (nếu có) không tự đổi lại.")) {
    const x = DB.get().cashEntries.find((e) => e.id === btn.dataset.del);
    await DB.remove("cashEntries", btn.dataset.del);
    if (x) DB.logActivity(`Xóa phiếu ${x.code} — ${x.category} ${fmt(x.amount)}đ`, x.amount, "🗑️");
    renderCashbook();
  }
});
function openCashVoucher(type) {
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
  $("#cashForm", card).onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const amount = readMoneyField($("#cvAmount", card));
    if (amount <= 0) { notify("Nhập số tiền lớn hơn 0."); return; }
    const customerId = type === "in" ? cvCustomerId : null;
    const category = fd.get("category");
    await DB.put("cashEntries", { id: DB.uid(type === "in" ? "pt" : "pc"), code: (type === "in" ? "PT" : "PC") + Date.now().toString().slice(-6), date: fd.get("date") || todayStr(), time: new Date().toISOString(), type, category, method: fd.get("method") || "cash", amount, person: fd.get("person").trim(), note: fd.get("note").trim(), customerId });
    if (type === "in" && customerId && category === "Khách trả nợ") {
      const c = DB.get().customers.find((x) => x.id === customerId);
      if (c) { c.debt = Math.max(0, (c.debt || 0) - amount); await DB.put("customers", c); }
    }
    // Ghi nhật ký cửa hàng (Hoạt động gần đây ở Tổng quan).
    const note = (fd.get("note") || "").trim();
    if (type === "in" && category === "Khách trả nợ") {
      const c = customerId ? DB.get().customers.find((x) => x.id === customerId) : null;
      DB.logActivity(`${c ? c.name : "Khách hàng"} trả nợ`, amount, "💵");
    } else if (type === "in") DB.logActivity(`Phiếu thu ${category}${note ? " — " + note : ""}`, amount, "💵");
    else DB.logActivity(`Phiếu chi ${category}${note ? " — " + note : ""}`, amount, "💸");
    closeModal(); renderCashbook();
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
  const prev = $("#storeLogoPreview");
  if (s.logo) { prev.src = s.logo; $("#logoPreviewWrap").hidden = false; } else $("#logoPreviewWrap").hidden = true;
  renderReceiptPreview();
}
let pendingLogo = null;
$("#uploadLogoBtn").addEventListener("click", () => $("#setStoreLogo").click());
$("#setStoreLogo").addEventListener("change", (e) => {
  const f = e.target.files[0]; if (!f) return;
  const r = new FileReader();
  r.onload = () => { pendingLogo = r.result; const p = $("#storeLogoPreview"); p.src = pendingLogo; $("#logoPreviewWrap").hidden = false; renderReceiptPreview(); };
  r.readAsDataURL(f);
});
// Nút X trên ảnh logo: xóa ảnh khỏi cài đặt in (bấm "Lưu cài đặt in" để lưu lại).
$("#removeLogoBtn").addEventListener("click", () => {
  pendingLogo = null;
  DB.get().settings.logo = "";
  $("#logoPreviewWrap").hidden = true;
  $("#setStoreLogo").value = "";
  renderReceiptPreview();
});
function sampleOrderForPreview() {
  return {
    code: "HD000001", date: todayStr(), time: new Date().toISOString(), customerName: "Khách lẻ",
    items: [
      { productId: "x", name: "Quả Anh Đào (Cherry) Đỏ Royal Lynn ÚC", unit: "Kg", qty: 2, price: 775000, discount: 0 },
      { productId: "y", name: "Quả quýt tươi đóng 2kg/hộp", unit: "Hộp", qty: 1, price: 180000, discount: 10000 },
    ],
    discountValue: 20000, shipping: 15000, payment: "cash", status: "completed",
  };
}
function buildReceiptHTML(o) {
  const s = DB.get().settings;
  const st = orderStats(o);
  const fs = s.receiptFontSize || 12;
  return `<div class="receipt" style="font-size:${fs}px">
    ${s.showLogo && s.logo ? `<div class="c"><img src="${s.logo}" style="max-width:48mm;max-height:20mm" alt=""></div>` : ""}
    <h4>${esc(s.storeName || "KOMATI")}</h4>
    ${s.showAddress ? `<div class="c">${esc(s.storeAddress || "")}<br>ĐT: ${esc(s.storePhone || "")}</div>` : ""}
    <hr>
    <div class="c"><b>HÓA ĐƠN BÁN HÀNG</b><br>${esc(o.code)} — ${dLabel(o.date)} ${new Date(o.time).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}</div>
    <div>Khách hàng: ${esc(o.customerName || "Khách lẻ")}</div>
    <hr>
    <table><thead><tr><th>Mặt hàng</th><th>SL</th><th>Giá</th><th>TT</th></tr></thead>
    <tbody>${o.items.map((it) => `<tr><td>${esc(it.name)}${it.discount ? `<br><small>Giảm ${fmt(it.discount)}đ</small>` : ""}</td><td>${it.qty}</td><td>${fmt(it.price)}</td><td>${fmt(it.price * it.qty - (it.discount || 0))}</td></tr>`).join("")}</tbody></table>
    <hr>
    <div class="r"><span>Giảm giá HĐ</span><span>−${fmt(o.discountValue || 0)}</span></div>
    <div class="r"><span>Thu khác (ship)</span><span>${fmt(o.shipping || 0)}</span></div>
    <div class="r" style="font-weight:700;font-size:1.15em"><span>TỔNG TIỀN</span><span>${fmt(st.revenue)}đ</span></div>
    <div class="r"><span>Thanh toán</span><span>${payLabelOrder(o)}</span></div>
    <hr>
    <div class="c">${esc(s.receiptFooter || "")}</div>
  </div>`;
}
function renderReceiptPreview() {
  const s = DB.get().settings;
  if (pendingLogo) s.logo = pendingLogo;
  s.receiptFontSize = parseInt($("#setReceiptFontSize").value) || 12;
  s.showLogo = $("#setShowLogo").checked;
  s.showAddress = $("#setShowAddress").checked;
  $("#receiptPreview").innerHTML = buildReceiptHTML(sampleOrderForPreview());
}
["setReceiptFontSize", "setShowLogo", "setShowAddress"].forEach((id) => $("#" + id).addEventListener("change", renderReceiptPreview));
$("#savePrintSettings").addEventListener("click", async () => {
  const s = DB.get().settings;
  s.storeName = $("#setStoreName").value.trim();
  s.storeAddress = $("#setStoreAddress").value.trim();
  s.storePhone = $("#setStorePhone").value.trim();
  s.receiptFooter = $("#setReceiptFooter").value.trim();
  s.receiptFontSize = parseInt($("#setReceiptFontSize").value) || 12;
  s.showLogo = $("#setShowLogo").checked;
  s.showAddress = $("#setShowAddress").checked;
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
    <div>${history.map((h) => `<div class="rank-row"><span>${new Date(h.time).toLocaleString("vi-VN")} — ${h.code}</span><b>${h.items.length} dòng kiểm · chênh lệch ${fmt(h.totalDiff)} </b></div>`).join("")}</div>` : ""}
    <div class="modal-actions">
      <button type="button" class="btn btn-outline" id="scCancel">Hủy</button>
      <button type="button" class="btn btn-primary" id="scSave">Lưu kiểm kho</button>
    </div>`, "xl");

  // Tích chọn do admin tự quyết: lọc/tìm kiếm KHÔNG tự tích hàng loạt,
  // chỉ có ô "Chọn tất cả" mới tích hàng loạt các dòng đang hiện.
  const scSel = new Set(); // khóa "productId|lotId"
  let scCat = "";
  function lotRows(p) {
    const lots = p.lots || [];
    if (!lots.length) {
      return `<tr data-pid="${p.id}" data-lot="">
      <td class="cb"><input type="checkbox" class="sc-check" data-id="${p.id}" data-lot="" ${scSel.has(p.id + "|") ? "checked" : ""}></td>
      <td><span class="pname">${esc(p.name)}</span><br><span class="psub">${esc(p.code)} · ${esc(p.unit)}</span></td>
      <td class="num" data-sys="${DB.roundQty(p.stock)}">${DB.roundQty(p.stock)} ${esc(p.unit)}</td>
      <td class="num"><input type="number" class="mini-input sc-counted" data-id="${p.id}" data-lot="" min="0" step="${compQtyStep(p.unit).step}" value="${DB.roundQty(p.stock)}" style="width:80px;text-align:right"></td>
      <td class="num sc-diff" data-id="${p.id}" data-lot="">0</td>
      <td><button type="button" class="btn btn-outline btn-sm sc-zero" data-id="${p.id}" data-lot="">Hết hàng</button></td>
    </tr>`;
    }
    const head = `<tr class="sc-prod" data-pid="${p.id}"><td></td><td colspan="5"><span class="pname">${esc(p.name)}</span> <span class="psub">${esc(p.code)} · ${esc(p.unit)} · tồn tổng ${p.stock}</span></td></tr>`;
    return head + lots.map((l) => `<tr class="sc-lot" data-pid="${p.id}" data-lot="${l.id}">
      <td class="cb"><input type="checkbox" class="sc-check" data-id="${p.id}" data-lot="${l.id}" ${scSel.has(p.id + "|" + l.id) ? "checked" : ""}></td>
      <td>↳ <b>${esc(l.code)}</b><br><span class="psub">HSD: ${l.expiryDate ? dLabel(l.expiryDate) : "không có"}</span></td>
      <td class="num" data-sys="${l.qty}">${l.qty} ${esc(p.unit)}</td>
      <td class="num"><input type="number" class="mini-input sc-counted" data-id="${p.id}" data-lot="${l.id}" min="0" step="${compQtyStep(p.unit).step}" value="${l.qty}" style="width:80px;text-align:right"></td>
      <td class="num sc-diff" data-id="${p.id}" data-lot="${l.id}">0</td>
      <td><button type="button" class="btn btn-outline btn-sm sc-zero" data-id="${p.id}" data-lot="${l.id}">Hết hàng</button></td>
    </tr>`).join("");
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
    let n = 0, diff = 0;
    $$(".sc-check:checked", card).forEach((cb) => {
      const row = cb.closest("tr");
      const sys = parseFloat(row.querySelector("[data-sys]").dataset.sys) || 0;
      const counted = parseFloat(row.querySelector(".sc-counted").value) || 0;
      const d = Math.round((counted - sys) * 100) / 100;
      const cell = row.querySelector(".sc-diff");
      cell.textContent = (d > 0 ? "+" : "") + d;
      cell.style.color = d === 0 ? "inherit" : d > 0 ? "var(--green)" : "var(--red)";
      n++;
      diff += d;
    });
    $$(".sc-check:not(:checked)", card).forEach((cb) => {
      const row = cb.closest("tr");
      const cell = row.querySelector(".sc-diff");
      cell.textContent = "—"; cell.style.color = "inherit";
    });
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
  $("#scTable", card).addEventListener("input", (e) => { if (e.target.classList.contains("sc-counted")) updateSummary(); });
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
    scSel.add(cb.dataset.id + "|" + (cb.dataset.lot || ""));
    updateSummary();
  });
  $("#scCancel", card).onclick = () => closeModal();
  $("#scSave", card).onclick = async () => {
    const items = [];
    let changed = 0;
    const touched = new Map();
    for (const cb of $$(".sc-check:checked", card)) {
      const row = cb.closest("tr");
      const p = db.products.find((x) => x.id === cb.dataset.id);
      if (!p) continue;
      const counted = parseFloat(row.querySelector(".sc-counted").value) || 0;
      const lotId = cb.dataset.lot || "";
      if (lotId) {
        const lot = (p.lots || []).find((l) => l.id === lotId);
        if (!lot) continue;
        const sys = parseFloat(lot.qty) || 0;
        items.push({ productId: p.id, name: p.name, unit: p.unit, lotId, lotCode: lot.code, expiryDate: lot.expiryDate || null, systemQty: sys, countedQty: counted, diff: Math.round((counted - sys) * 100) / 100 });
        if (counted !== sys) { lot.qty = counted; changed++; touched.set(p.id, p); }
      } else {
        const sys = p.stock || 0;
        items.push({ productId: p.id, name: p.name, unit: p.unit, lotId: "", lotCode: "", expiryDate: p.expiryDate || null, systemQty: sys, countedQty: counted, diff: Math.round((counted - sys) * 100) / 100 });
        if (counted !== sys) { p.stock = counted; changed++; touched.set(p.id, p); }
      }
    }
    if (!items.length) { notify("Chưa chọn mặt hàng nào để kiểm."); return; }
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
  };
}
$("#stockCheckBtn").addEventListener("click", openStockCheck);
