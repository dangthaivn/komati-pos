// Farm Plus Shop — trang bán hàng cho khách (bản thử v1, CHỈ chạy trên dev).
// Giao diện mới (v91-dev): logo Farm Plus, slogan lớn, tìm kiếm + sắp xếp
// giá, hàng theo từng nhóm (mỗi nhóm 8 món mới nhất còn hàng), nút Zalo nổi,
// đánh giá khách hàng, footer "Farm Plus có mặt từ năm 2018".
// Đọc kho sản phẩm công khai qua Firebase (publicProducts + categories + shopSettings).
// categories; khách chỉ được TẠO đơn trong onlineOrders, không đọc/sửa/xóa).
// Đơn khách đặt KHÔNG trừ kho — nhân viên xác nhận trong app dev mới trừ kho.
(function () {
  "use strict";
  // ---------- Tiện ích (dùng lại logic của app) ----------
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // Chỉ chấp nhận URL ảnh an toàn (http/https hoặc data:image/png|jpeg|jpg|webp|gif;base64) để chống Stored XSS.
  const safeImgUrl = (u) => {
    const s = String(u || "").trim();
    if (!s) return "";
    if (/^https?:\/\/[^\s"'<>()]+$/i.test(s)) return s;
    if (/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(s)) return s;
    return "";
  };
  const normSearch = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
  const matchKeywords = (fields, q) => {
    const words = normSearch(q).split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const hay = fields.map(normSearch).join(" ");
    return words.every((w) => hay.includes(w));
  };
  const fmtMoney = (n) => Math.round(Number(n) || 0).toLocaleString("vi-VN");
  const roundQty = (q) => { const n = parseFloat((+q || 0).toFixed(3)); return isNaN(n) ? 0 : n; };
  const fmtQty = (q) => roundQty(q).toLocaleString("vi-VN", { maximumFractionDigits: 3 });
  // Bước số lượng: hàng cân (Kg) cho lẻ 0.1; hàng đếm (Hộp, Cái, Lon...) chỉ số nguyên.
  const qtyStep = (unit) => (String(unit || "").trim().toLowerCase() === "kg" ? 0.1 : 1);
  // "Mới nhất": hàng chưa lưu ngày tạo, dùng mã hàng giảm dần làm mốc
  // (mã sau thường là hàng nhập sau — đúng với cả mã tự sinh lẫn mã kiểm kê).
  // Khi Sếp đã sắp xếp vị trí trong tab "Web bán hàng" (shopOrder) thì
  // thứ tự đó thắng; món chưa có shopOrder vẫn xếp theo mã giảm dần.
  const byShopOrder = (a, b) => {
    const oa = (typeof a.shopOrder === "number" ? a.shopOrder : 1e9);
    const ob = (typeof b.shopOrder === "number" ? b.shopOrder : 1e9);
    if (oa !== ob) return oa - ob;
    return String(b.code || "").localeCompare(String(a.code || ""));
  };
  const sortProducts = (list, mode) => {
    const arr = [...list];
    if (mode === "price-desc") arr.sort((a, b) => (b.price || 0) - (a.price || 0));
    else if (mode === "price-asc") arr.sort((a, b) => (a.price || 0) - (b.price || 0));
    else arr.sort(byShopOrder);
    return arr;
  };
  const sortCats = (list) => {
    const arr = [...list];
    arr.sort((a, b) => {
      const oa = (typeof a.shopOrder === "number" ? a.shopOrder : 1e9);
      const ob = (typeof b.shopOrder === "number" ? b.shopOrder : 1e9);
      if (oa !== ob) return oa - ob;
      return String(a.name || "").localeCompare(String(b.name || ""), "vi");
    });
    return arr;
  };
  let toastTimer = null;
  function toast(msg) {
    const t = $("#shopToast");
    t.textContent = msg; t.style.display = "block";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.style.display = "none"; }, 2500);
  }

  // ---------- Trạng thái ----------
  let categories = [];
  let products = []; // chỉ món còn hàng, không phải combo (v1)
  let activeCat = "";
  let query = "";
  let sortMode = "new";
  let detailId = null;
  let detailQty = 1;
  const expandedGroups = new Set(); // nhóm đã bấm "Xem thêm"
  const GROUP_LIMIT = 8; // mỗi nhóm hiển thị tối đa 8 món mới nhất còn hàng
  const CART_KEY = "farmplus_shop_cart_v1";
  let cart = []; // [{productId, qty}]
  try { cart = JSON.parse(localStorage.getItem(CART_KEY) || "[]"); if (!Array.isArray(cart)) cart = []; } catch (e) { cart = []; }
  function saveCart() { try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch (e) { /* bỏ qua */ } }

  const catName = (id) => { const c = categories.find((x) => x.id === id); return c ? c.name : ""; };
  const prodById = (id) => products.find((p) => p.id === id);
  const cartQty = (id) => { const l = cart.find((x) => x.productId === id); return l ? l.qty : 0; };
  function cartTotal() {
    return cart.reduce((s, l) => { const p = prodById(l.productId); return s + (p ? p.price * l.qty : 0); }, 0);
  }
  function cartCount() { return cart.reduce((s, l) => s + l.qty, 0); }

  // ---------- Firebase ----------
  let db = null;
  function initFirebase() {
    if (typeof firebase === "undefined" || !window.KOMATI_FIREBASE_CONFIG) {
      $("#shopStatus").innerHTML = '<div class="big">⚠️</div>Không tải được kết nối cửa hàng. Kiểm tra mạng rồi tải lại trang.';
      return false;
    }
    if (!firebase.apps.length) firebase.initializeApp(KOMATI_FIREBASE_CONFIG);
    db = firebase.firestore();
    return true;
  }

  // ---------- Cài đặt giao diện web (tab "Web bán hàng" trong app) ----------
  // Doc shopSettings/main: heroImage, slogan1, slogan2, logoImage, storeName,
  // tagline1 (1 dòng giới thiệu duy nhất; tagline2 cũ nếu còn thì nối vào).
  // Thiếu doc/field nào thì giữ mặc định trong HTML.
  function applyShopSettings(s) {
    if (!s) return;
    const heroUrl = safeImgUrl(s.heroImage);
    if (heroUrl) { const h = $("#heroSec"); if (h) h.style.backgroundImage = `url("${heroUrl}")`; }
    if (typeof s.heroPosition === "number") { const h = $("#heroSec"); if (h) h.style.backgroundPosition = `center ${Math.max(0, Math.min(100, s.heroPosition))}%`; }
    if (s.slogan1 || s.slogan2) {
      const h1 = $("#heroSlogan");
      if (h1) h1.innerHTML = `${esc(s.slogan1 || "")}<br><span class="tone">${esc(s.slogan2 || "")}</span>`;
    }
    const logoUrl = safeImgUrl(s.logoImage);
    if (logoUrl) { const im = $("#shopLogo"); if (im) im.src = logoUrl; }
    if (s.storeName) { const n = $("#shopName"); if (n) n.textContent = s.storeName; }
    // Câu giới thiệu chỉ 1 dòng: nối tagline1 + tagline2 cũ (nếu còn) bằng " - ".
    const tag = [s.tagline1, s.tagline2].filter((x) => x && String(x).trim()).join(" - ");
    if (tag) { const t = $("#shopTag"); if (t) t.textContent = tag; }
    if (Array.isArray(s.reviews)) {
      // Màu nền mặc định của 3 avatar (khớp HTML) — dùng khi không có ảnh.
      const revColors = ["#43a047", "#0288d1", "#ec407a"];
      s.reviews.forEach((r, i) => {
        if (!r) return;
        const nm = $("#revName" + i); if (nm && r.name) nm.textContent = r.name;
        const tx = $("#revText" + i); if (tx && r.text) tx.textContent = "“" + r.text + "”";
        // Có ảnh khách hàng thì hiện ảnh, không có thì hiện viết tắt như cũ.
        const av = $("#revAvt" + i);
        if (av) {
          const avUrl = safeImgUrl(r.avatar);
          if (avUrl) {
            av.innerHTML = `<img src="${esc(avUrl)}" alt="">`;
            av.style.background = "transparent";
          } else {
            const initials = String(r.name || "?").replace(/^(Chị|Anh|Cô|Chú|Bác)\s+/i, "").split(/\s+/).map((w) => w[0] || "").join("").slice(0, 2).toUpperCase() || "?";
            av.textContent = initials;
            av.style.background = revColors[i % 3];
          }
        }
      });
    }
  }
  async function loadShopSettings() {
    try {
      const doc = await db.collection("shopSettings").doc("main").get();
      if (doc.exists) applyShopSettings(doc.data());
    } catch (e) { console.warn("Không tải được cài đặt giao diện web:", e); }
  }

  async function loadShop() {
    try {
      const [catSnap, prodSnap] = await Promise.all([
        db.collection("categories").get(),
        // Đọc kho công khai publicProducts (chỉ gồm trường hiển thị, không có giá vốn/lô/HSD).
        db.collection("publicProducts").where("stock", ">", 0).get(),
      ]);
      categories = catSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      // Loại hàng bị tắt trong tab "Web bán hàng" của app (shopVisible === false)
      // thì ẩn cả nhóm lẫn các món trong nhóm khỏi trang bán.
      const hiddenCats = new Set(categories.filter((c) => c.shopVisible === false).map((c) => c.id));
      categories = sortCats(categories.filter((c) => !hiddenCats.has(c.id)));
      // Chỉ món còn từ 1 đơn vị trở lên mới lên web (0,92 Kg thì không).
      products = prodSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((p) => !p.isBundle && roundQty(p.stock) >= 1 && !hiddenCats.has(p.categoryId));
      // Giỏ có thể chứa món đã hết hàng (bán hết sau khi khách bỏ giỏ): bỏ khỏi giỏ.
      cart = cart.filter((l) => prodById(l.productId));
      saveCart();
      renderCats();
      renderGroups();
      renderCartBtn();
      $("#shopStatus").hidden = true;
    } catch (e) {
      console.error("Tải hàng hóa thất bại:", e);
      $("#shopStatus").innerHTML = '<div class="big">⚠️</div>Không tải được hàng hóa (quyền xem hàng chưa mở hoặc mất mạng). Thử tải lại trang.';
    }
  }

  // ---------- Vẽ danh mục + nhóm hàng ----------
  function renderCats() {
    const el = $("#shopCats");
    el.innerHTML = `<button class="chip${activeCat === "" ? " active" : ""}" data-cat="" type="button">Tất cả</button>` +
      categories.map((c) => `<button class="chip${activeCat === c.id ? " active" : ""}" data-cat="${esc(c.id)}" type="button">${esc(c.name)}</button>`).join("");
    el.querySelectorAll(".chip").forEach((b) => (b.onclick = () => { activeCat = b.dataset.cat; renderCats(); renderGroups(); }));
  }
  function visibleProducts() {
    return products.filter((p) =>
      (!activeCat || p.categoryId === activeCat) &&
      matchKeywords([p.name, p.code, catName(p.categoryId)], query));
  }
  function cardHTML(p) {
    const imgUrl = safeImgUrl(p.image);
    return `<div class="card" data-id="${esc(p.id)}">
      <div class="thumb">${imgUrl ? `<img src="${esc(imgUrl)}" alt="${esc(p.name)}" loading="lazy">` : "🖼️"}</div>
      <div class="body">
        <div class="name">${esc(p.name)}</div>
        <div class="price">${fmtMoney(p.price)}đ / ${esc(p.unit)}</div>
        <button class="add" type="button" data-add="${esc(p.id)}">+ Thêm vào giỏ</button>
      </div>
    </div>`;
  }
  function bindCards(root) {
    root.querySelectorAll(".card").forEach((c) => (c.onclick = (e) => {
      if (e.target.closest("[data-add]")) return; // nút Thêm xử lý riêng
      openDetail(c.dataset.id);
    }));
    root.querySelectorAll("[data-add]").forEach((b) => (b.onclick = (e) => {
      e.stopPropagation();
      addToCart(b.dataset.add, 1); // Bấm "+ Thêm vào giỏ" là thêm 1 (cả Kg lẫn hàng đếm) — v110
    }));
  }
  function renderGroups() {
    const wrap = $("#shopGroups");
    const st = $("#shopStatus");
    const list = visibleProducts();
    if (!products.length) {
      wrap.innerHTML = "";
      st.hidden = false;
      st.innerHTML = '<div class="big">🛒</div>Cửa hàng hiện chưa có món nào còn hàng.';
      return;
    }
    // Đang tìm kiếm: gom tất cả kết quả vào 1 mục (không chia nhóm nữa).
    if (query.trim()) {
      st.hidden = true;
      if (!list.length) {
        wrap.innerHTML = "";
        st.hidden = false;
        st.innerHTML = '<div class="big">🔍</div>Không tìm thấy món nào khớp. Thử từ khác hoặc chọn nhóm hàng khác.';
        return;
      }
      const sorted = sortProducts(list, sortMode);
      wrap.innerHTML = `<section class="group-sec">
        <div class="group-head"><p class="eyebrow">Tìm kiếm</p><h2>Kết quả tìm kiếm</h2><div class="gcount">${sorted.length} món</div></div>
        <div class="shop-grid">${sorted.map(cardHTML).join("")}</div>
      </section>`;
      bindCards(wrap);
      return;
    }
    st.hidden = true;
    // Mặc định: từng nhóm 1 mục, mỗi nhóm tối đa 8 món mới nhất còn hàng.
    const cats = categories.filter((c) => !activeCat || c.id === activeCat);
    let html = "";
    let shown = 0;
    for (const c of cats) {
      const items = sortProducts(products.filter((p) => p.categoryId === c.id), sortMode);
      if (!items.length) continue;
      const expanded = expandedGroups.has(c.id);
      const page = expanded ? items : items.slice(0, GROUP_LIMIT);
      shown += page.length;
      html += `<section class="group-sec" data-group="${esc(c.id)}">
        <div class="group-head"><h2>${esc(c.name)}</h2><div class="gcount">${items.length} món còn hàng</div></div>
        <div class="shop-grid">${page.map(cardHTML).join("")}</div>
        ${items.length > GROUP_LIMIT && !expanded ? `<div class="more-wrap"><button class="more-btn" type="button" data-more="${esc(c.id)}">Xem thêm ${items.length - GROUP_LIMIT} món ↓</button></div>` : ""}
      </section>`;
    }
    // Nhóm hàng chưa phân loại (không có categoryId) vẫn hiện nếu có.
    const ungrouped = sortProducts(products.filter((p) => !p.categoryId), sortMode);
    if (ungrouped.length && !activeCat) {
      const page = ungrouped.slice(0, GROUP_LIMIT);
      shown += page.length;
      html += `<section class="group-sec">
        <div class="group-head"><h2>Hàng khác</h2><div class="gcount">${ungrouped.length} món còn hàng</div></div>
        <div class="shop-grid">${page.map(cardHTML).join("")}</div>
      </section>`;
    }
    if (!shown) {
      wrap.innerHTML = "";
      st.hidden = false;
      st.innerHTML = '<div class="big">🛒</div>Nhóm này hiện chưa có món nào còn hàng.';
      return;
    }
    wrap.innerHTML = html;
    bindCards(wrap);
    wrap.querySelectorAll("[data-more]").forEach((b) => (b.onclick = () => {
      expandedGroups.add(b.dataset.more);
      renderGroups();
    }));
  }

  // ---------- Chi tiết món ----------
  function openDetail(id) {
    const p = prodById(id);
    if (!p) return;
    detailId = id;
    detailQty = 1;
    const step = qtyStep(p.unit);
    const imgUrl = safeImgUrl(p.image);
    $("#detailSheet").innerHTML = `
      <button class="close-x" type="button" data-close="detailModal">✕</button>
      ${imgUrl ? `<img class="detail-img" src="${esc(imgUrl)}" alt="${esc(p.name)}">` : `<div class="detail-img-ph">🖼️</div>`}
      <h2 style="margin-top:12px">${esc(p.name)}</h2>
      <div class="muted">${esc(p.code)} · ${esc(catName(p.categoryId))}</div>
      <div class="detail-price">${fmtMoney(p.price)}đ / ${esc(p.unit)}</div>
      <div class="muted">${cartQty(p.id) ? "Đã có " + fmtQty(cartQty(p.id)) + " " + esc(p.unit) + " trong giỏ" : "Chưa có trong giỏ"}</div>
      <div class="qty-row">
        <button class="step" type="button" id="dMinus">−</button>
        <span class="qv" id="dQty">${fmtQty(detailQty)} ${esc(p.unit)}</span>
        <button class="step" type="button" id="dPlus">+</button>
      </div>
      <button class="btn btn-primary" type="button" id="dAdd">Thêm vào giỏ</button>`;
    $("#detailModal").hidden = false;
    syncBodyLock();
    const upd = () => { $("#dQty").textContent = `${fmtQty(detailQty)} ${p.unit || ""}`; };
    $("#dMinus").onclick = () => { detailQty = roundQty(Math.max(step, detailQty - step)); upd(); };
    $("#dPlus").onclick = () => { detailQty = roundQty(Math.min(Number(p.stock) || 0, detailQty + step)); upd(); };
    $("#dAdd").onclick = () => { addToCart(p.id, detailQty); closeModal("detailModal"); };
  }

  // ---------- Giỏ ----------
  function addToCart(id, qty) {
    const p = prodById(id);
    if (!p) return;
    const max = Number(p.stock) || 0;
    const cur = cartQty(id);
    const next = roundQty(Math.min(max, cur + qty));
    if (next <= cur) { toast(`Món này chỉ còn ${fmtQty(max)} ${p.unit || ""}.`); return; }
    const line = cart.find((x) => x.productId === id);
    if (line) line.qty = next; else cart.push({ productId: id, qty: next });
    saveCart();
    renderCartBtn();
    if (cur + qty > max) toast(`Chỉ còn ${fmtQty(max)} ${p.unit || ""} ${p.name} — đã thêm hết số còn lại vào giỏ.`);
    else toast(`Đã thêm ${fmtQty(next - cur)} ${p.unit || ""} ${p.name} vào giỏ.`);
  }
  function setCartQty(id, qty) {
    const p = prodById(id);
    if (!p) return;
    const step = qtyStep(p.unit);
    const max = Number(p.stock) || 0;
    const q = roundQty(Math.max(0, Math.min(max, qty)));
    const line = cart.find((x) => x.productId === id);
    if (!line) return;
    if (q <= 0) cart = cart.filter((x) => x.productId !== id);
    else line.qty = q;
    saveCart();
    renderCartBtn();
    renderCartLines();
  }
  function renderCartBtn() {
    const n = cartCount();
    $("#cartBadge").textContent = fmtQty(n);
    $("#cartBtn").disabled = n <= 0;
  }
  function renderCartLines() {
    const el = $("#cartLines");
    if (!cart.length) {
      el.innerHTML = '<p class="muted" style="text-align:center;padding:18px 0">Giỏ đang trống. Chọn món rồi bấm “Thêm vào giỏ” nhé.</p>';
      $("#cartSum").textContent = "0đ";
      $("#coSubmit").disabled = true;
      return;
    }
    $("#coSubmit").disabled = false;
    el.innerHTML = cart.map((l) => {
      const p = prodById(l.productId);
      if (!p) return "";
      const step = qtyStep(p.unit);
      const imgUrl = safeImgUrl(p.image);
      return `<div class="cart-line">
        <div class="thumb">${imgUrl ? `<img src="${esc(imgUrl)}" alt="">` : "🖼️"}</div>
        <div class="info">
          <div class="nm">${esc(p.name)}</div>
          <div class="pr">${fmtMoney(p.price)}đ / ${esc(p.unit)}</div>
        </div>
        <div class="step">
          <button type="button" data-dec="${esc(p.id)}">−</button>
          <span class="qv">${fmtQty(l.qty)} ${esc(p.unit)}</span>
          <button type="button" data-inc="${esc(p.id)}">+</button>
        </div>
        <button type="button" class="cart-rm" data-rm="${esc(p.id)}" title="Xóa khỏi giỏ">✕</button>
      </div>`;
    }).join("");
    el.querySelectorAll("[data-dec]").forEach((b) => (b.onclick = () => setCartQty(b.dataset.dec, cartQty(b.dataset.dec) - qtyStep(prodById(b.dataset.dec).unit))));
    el.querySelectorAll("[data-inc]").forEach((b) => (b.onclick = () => setCartQty(b.dataset.inc, cartQty(b.dataset.inc) + qtyStep(prodById(b.dataset.inc).unit))));
    el.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = () => setCartQty(b.dataset.rm, 0)));
    $("#cartSum").textContent = fmtMoney(cartTotal()) + "đ";
  }
  function openCart() {
    renderCartLines();
    $("#cartModal").hidden = false;
    syncBodyLock();
  }

  // ---------- Đặt đơn ----------
  // Khoa cuon man hinh chinh khi co modal mo (dien thoai): vuot trong
  // sheet gio hang / chi tiet mon khong duoc keo theo trang sau lung.
  // overscroll-behavior: contain (CSS .sheet) chan vuot tran bien tren/duoi
  // cua sheet; overflow:hidden tren body chan cuon nen. Dong het modal thi mo lai.
  function syncBodyLock() {
    const anyOpen = [...document.querySelectorAll(".shop-modal")].some((m) => !m.hidden);
    document.body.classList.toggle("modal-open", anyOpen);
  }
  function closeModal(id) { $("#" + id).hidden = true; syncBodyLock(); }
  // Đóng modal: dùng ủy quyền (delegation) vì nút ✕ của chi tiết món được
  // tạo động trong openDetail — gắn trực tiếp lúc tải trang sẽ không bắt được nó.
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-close]");
    if (b) closeModal(b.dataset.close);
  });
  document.querySelectorAll(".shop-modal").forEach((m) => m.addEventListener("click", (e) => { if (e.target === m) { m.hidden = true; syncBodyLock(); } }));
  // Chọn phương thức nhận hàng / thanh toán (kiểu pill).
  document.querySelectorAll(".radio-pill").forEach((pill) => (pill.onclick = () => {
    const group = pill.parentElement;
    group.querySelectorAll(".radio-pill").forEach((x) => x.classList.remove("on"));
    pill.classList.add("on");
    pill.querySelector("input").checked = true;
  }));
  function genOrderCode() {
    const d = new Date();
    const ymd = String(d.getFullYear()).slice(2) + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0");
    return "ON" + ymd + "-" + String(Math.floor(1000 + Math.random() * 9000));
  }
  async function submitOrder() {
    const err = $("#coErr");
    err.textContent = "";
    if (!cart.length) { err.textContent = "Giỏ đang trống, chọn món trước đã."; return; }
    const name = $("#coName").value.trim();
    const phone = $("#coPhone").value.trim().replace(/[\s.]/g, "");
    const address = $("#coAddress").value.trim();
    const note = $("#coNote").value.trim();
    const delivery = (document.querySelector('input[name="delivery"]:checked') || {}).value || "pickup";
    const payment = (document.querySelector('input[name="payment"]:checked') || {}).value || "cod";
    if (!name) { err.textContent = "Nhập tên của bạn."; $("#coName").focus(); return; }
    if (!/^0\d{8,10}$/.test(phone)) { err.textContent = "Số điện thoại chưa đúng (bắt đầu bằng 0, 9–11 số)."; $("#coPhone").focus(); return; }
    if (delivery === "delivery" && !address) { err.textContent = "Giao hàng thì nhập địa chỉ nhận hàng."; $("#coAddress").focus(); return; }
    // Kiểm tra lại tồn kho lúc đặt (tránh khách đặt món vừa hết hàng).
    const items = [];
    for (const l of cart) {
      const p = prodById(l.productId);
      if (!p) { err.textContent = "Có món trong giỏ đã hết hàng, giỏ đã tự cập nhật lại."; renderCartLines(); renderCartBtn(); return; }
      if (l.qty > (Number(p.stock) || 0)) {
        err.textContent = `Món ${p.name} chỉ còn ${fmtQty(p.stock)} ${p.unit || ""} — giảm số lượng rồi đặt lại.`;
        return;
      }
      items.push({ productId: p.id, code: p.code || "", name: p.name, price: p.price, qty: l.qty, unit: p.unit, image: p.image || "" });
    }
    const total = items.reduce((s, it) => s + it.price * it.qty, 0);
    const code = genOrderCode();
    const btn = $("#coSubmit");
    btn.disabled = true;
    btn.textContent = "Đang gửi đơn…";
    try {
      await db.collection("onlineOrders").add({
        code,
        customerName: name,
        customerPhone: phone,
        customerAddress: delivery === "pickup" ? (address || "Nhận tại cửa hàng") : address,
        note,
        deliveryMethod: delivery,
        payment,
        items,
        total,
        shipFee: 0,
        status: "chờ xác nhận",
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        source: "shop",
      });
      // Báo ngay cho nhân viên (v132-dev): gọi function để gửi thông báo đẩy
      // tới máy admin + nhân viên trong 2-5 giây (thay cho chờ Scheduler
      // quét mỗi phút). Chỉ chạy trên bản chính (project komati-31dc0);
      // lỗi thì bỏ qua — Scheduler vẫn quét lại nên đơn không mất thông báo.
      try {
        if (typeof KOMATI_FIREBASE_CONFIG !== "undefined" && KOMATI_FIREBASE_CONFIG.projectId === "komati-31dc0") {
          fetch("https://asia-southeast1-komati-31dc0.cloudfunctions.net/checkNewOrders", { method: "GET" }).catch(() => {});
        }
      } catch (e) { /* bỏ qua */ }
      cart = [];
      saveCart();
      renderCartBtn();
      renderCartLines();
      closeModal("cartModal");
      $("#successCode").textContent = code;
      $("#successModal").hidden = false;
      syncBodyLock();
      $("#coName").value = ""; $("#coPhone").value = ""; $("#coAddress").value = ""; $("#coNote").value = "";
    } catch (e) {
      console.error("Đặt đơn thất bại:", e);
      err.textContent = "Gửi đơn chưa được (" + (e && e.message ? e.message : "lỗi mạng") + "). Kiểm tra mạng rồi thử lại.";
    } finally {
      btn.disabled = false;
      btn.textContent = "Đặt đơn";
    }
  }

  // ---------- Khởi động ----------
  $("#shopSearch").addEventListener("input", (e) => { query = e.target.value; renderGroups(); });
  $("#shopSort").addEventListener("change", (e) => { sortMode = e.target.value; renderGroups(); });
  $("#cartBtn").onclick = openCart;
  $("#coSubmit").onclick = submitOrder;
  if (initFirebase()) { loadShopSettings(); loadShop(); }
})();
