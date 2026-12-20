/* KOMATI — màn hình Bán hàng (POS). */
let posCart = []; // {productId, name, unit, qty, price, costPrice, discount, unitOptions}
let posCustomer = null;
let posOnlineOrderId = null; // đơn online đang chuyển qua POS (saveOrder xong sẽ đánh dấu "đã xác nhận").
let posCodMethod = "cash"; // COD: shipper trả tiền hàng bằng "cash" (vào két) hay "transfer" (vào ngân hàng)
let posPayment = "cash"; // cash | transfer | debt | cod (COD: shipper ứng tiền hàng, tự giữ phí ship)
let posDiscountType = "amount"; // amount (VNĐ) | percent (%)
// Khách đưa có đang do nhân viên tự nhập số khác với Tổng tiền không.
let posPaidManual = false;
// Ô tích "Đã trả shipper" ở POS (chỉ hiện khi có phí ship và không phải
// COD) — mặc định tích sẵn vì Sếp trả shipper ngay từng đơn.
let posShipPaid = true;

// ----- Nhiều hóa đơn cùng lúc (tab hóa đơn) -----
// Mỗi hóa đơn giữ riêng giỏ hàng, khách, phương thức, giảm giá, ship,
// tiền khách đưa... Nhân viên bấm ＋ để thêm hóa đơn mới, bấm tab để
// chuyển qua lại giữa các hóa đơn đang tính. Trạng thái hóa đơn đang
// mở nằm ở các biến posCart/posCustomer/... như cũ; chuyển tab thì
// "chụp" trạng thái hiện tại vào hóa đơn cũ rồi "nạp" hóa đơn mới vào.
let posInvoices = [];
let posActiveId = null;
function posBlankInvoice() {
  return { id: DB.uid("inv"), cart: [], customer: null, payment: "cash", codMethod: "cash", discountType: "amount", discountValue: "0", shipping: "0", paid: "0", paidManual: false, shipPaid: true };
}
function posSnapshot() {
  const inv = posInvoices.find((x) => x.id === posActiveId);
  if (!inv) return;
  inv.cart = posCart;
  inv.customer = posCustomer;
  inv.payment = posPayment;
  inv.codMethod = posCodMethod;
  inv.discountType = posDiscountType;
  inv.discountValue = $("#posDiscountValue").value;
  inv.shipping = $("#posShipping").value;
  inv.paid = $("#posPaid").value;
  inv.paidManual = posPaidManual;
  inv.shipPaid = posShipPaid;
}
function posApplyInvoice(inv) {
  posActiveId = inv.id;
  posCart = inv.cart;
  posCustomer = inv.customer;
  posPayment = inv.payment;
  posCodMethod = inv.codMethod || "cash";
  posDiscountType = inv.discountType;
  posPaidManual = inv.paidManual;
  posShipPaid = inv.shipPaid;
  $("#posDiscountValue").value = inv.discountValue;
  $("#posShipping").value = inv.shipping;
  $("#posPaid").value = inv.paid;
  $("#posShipPaid").checked = inv.shipPaid;
  $$("#posDiscountTypeSeg .seg-btn").forEach((b) => b.classList.toggle("selected", b.dataset.t === inv.discountType));
  $$("#posPayBoxes .pay-box").forEach((b) => b.classList.toggle("selected", b.dataset.pay === inv.payment));
  const isCash = inv.payment === "cash";
  $("#posPaidRow").hidden = !isCash;
  $("#posChangeRow").hidden = !isCash;
  $("#posPaidSuggest").hidden = !isCash;
  syncCodMethodRow();
  renderPOS();
}
function posSwitchTo(inv) { posSnapshot(); posApplyInvoice(inv); }
function posNewInvoice() {
  posSnapshot();
  const inv = posBlankInvoice();
  posInvoices.push(inv);
  posApplyInvoice(inv);
}
function renderPosInvTabs() {
  const box = $("#posInvTabs");
  if (!box) return;
  box.innerHTML = posInvoices.map((inv, i) => {
    const n = (inv.cart || []).length;
    return `<button type="button" class="pos-inv-tab${inv.id === posActiveId ? " active" : ""}" data-inv="${inv.id}">HĐ ${i + 1}${n ? ` (${n})` : ""}${posInvoices.length > 1 ? `<span class="pos-inv-x" data-inv-x="${inv.id}" title="Đóng hóa đơn này">✕</span>` : ""}</button>`;
  }).join("") + `<button type="button" class="pos-inv-add" id="posInvAdd" title="Thêm hóa đơn mới">＋</button>`;
}
async function posCloseInvoice(id) {
  const inv = posInvoices.find((x) => x.id === id);
  if (!inv || posInvoices.length <= 1) return;
  if ((inv.cart || []).length || inv.customer) {
    if (!await confirmBox("Đóng hóa đơn", `Đóng hóa đơn HĐ ${posInvoices.indexOf(inv) + 1} đang tính? Hàng trong hóa đơn này sẽ mất.`)) return;
  }
  posInvoices = posInvoices.filter((x) => x.id !== id);
  if (id === posActiveId) posApplyInvoice(posInvoices[0]);
  else renderPosInvTabs();
}
$("#posInvTabs").addEventListener("click", (e) => {
  const x = e.target.closest("[data-inv-x]");
  if (x) { posCloseInvoice(x.dataset.invX); return; }
  if (e.target.closest("#posInvAdd")) { posNewInvoice(); return; }
  const tab = e.target.closest("[data-inv]");
  if (tab) {
    const inv = posInvoices.find((v) => v.id === tab.dataset.inv);
    if (inv && inv.id !== posActiveId) posSwitchTo(inv);
  }
});
// Khởi tạo: luôn có ít nhất 1 hóa đơn trống.
posInvoices = [posBlankInvoice()];
posActiveId = posInvoices[0].id;
// Số lượng hiển thị tối đa 3 số lẻ (VD 2.366 Kg), bỏ số 0 thừa.
const fmtQty = (q) => { const n = parseFloat((+q || 0).toFixed(3)); return isNaN(n) ? 0 : n; };

// ----- Ô tiền trong hóa đơn: hiển thị dấu chấm phân cách nghìn -----
// VD gõ 100000 → hiện "100.000", gõ 12000 → "12.000". Ô input phải là text
// (input number không cho gõ dấu chấm), nên tự định dạng khi gõ + tự đọc
// số khi tính. moneyInput/DB.parseNum đọc "100.000" thành 100 nên KHÔNG
// dùng cho các ô này — đọc bằng readMoneyField (chỉ lấy chữ số).
function fmtMoneyField(el) {
  const digits = String(el.value).replace(/\D/g, "");
  if (!digits) { el.value = ""; return; }
  // Giữ vị trí con trỏ: đếm có bao nhiêu chữ số đứng trước con trỏ cũ.
  const before = String(el.value).slice(0, el.selectionStart).replace(/\D/g, "").length;
  el.value = fmt(parseInt(digits, 10));
  let pos = 0, seen = 0;
  while (pos < el.value.length && seen < before) { if (/\d/.test(el.value[pos])) seen++; pos++; }
  try { el.setSelectionRange(pos, pos); } catch (e) { /* input chưa focus */ }
}
function readMoneyField(el) { return parseInt(String(el.value).replace(/\D/g, ""), 10) || 0; }
// Chế độ % (giảm giá): số nhỏ, không thêm dấu chấm; cho phép số lẻ (VD 7.5).
function readPercentField(el) { return parseFloat(String(el.value).replace(/[^\d.,]/g, "").replace(",", ".")) || 0; }

// ----- Bán hàng trên điện thoại: 2 màn hình riêng -----
// "pick": chỉ hiện phần tìm kiếm + danh sách hàng hóa.
// "bill": chỉ hiện hóa đơn, phía trên có thanh tìm kiếm để quay lại thêm hàng.
// Máy tính giữ nguyên bố cục 2 cột cạnh nhau.
let posMobileView = "pick";
const isMobilePos = () => window.matchMedia("(max-width: 960px)").matches;
function setPosMobileView(v) {
  posMobileView = v;
  const sec = $("#view-pos");
  sec.classList.toggle("pos-m-bill", v === "bill");
  sec.classList.toggle("pos-m-pick", v === "pick");
  window.scrollTo({ top: 0 });
}

function renderPosCustomer() {
  const picked = $("#posCustPicked"), input = $("#posCustSearch");
  if (posCustomer) {
    picked.hidden = false;
    $("#posCustName").textContent = posCustomer.name;
    $("#posCustPhone").textContent = posCustomer.phone ? " — " + posCustomer.phone : "";
    $("#posCustDebt").textContent = (posCustomer.debt || 0) > 0 ? `Nợ ${fmt(posCustomer.debt)}đ` : "";
    input.value = "";
    input.placeholder = posCustomer.name + (posCustomer.phone ? " — " + posCustomer.phone : "");
  } else {
    picked.hidden = true;
    input.placeholder = "Tìm khách hàng (tên, SĐT, địa chỉ)…";
  }
}
function setPosPayment(p) {
  posPayment = p;
  $$("#posPayBoxes .pay-box").forEach((b) => b.classList.toggle("selected", b.dataset.pay === p));
  const t = posTotals();
  // Tiền mặt: Khách đưa mặc định bằng Tổng tiền. Chuyển khoản / COD: đủ
  // tiền (COD thì khách trả đủ cho shipper, cửa hàng nhận tiền hàng từ
  // shipper). Ghi nợ: khách chưa đưa tiền. Chỉ Tiền mặt mới hiện dòng
  // Khách đưa / Tiền thừa.
  if (p === "cash") { posPaidManual = false; $("#posPaid").value = fmt(t.total); }
  if (p === "transfer" || p === "cod") $("#posPaid").value = fmt(t.total);
  if (p === "debt") $("#posPaid").value = fmt(0);
  const isCash = p === "cash";
  $("#posPaidRow").hidden = !isCash;
  $("#posChangeRow").hidden = !isCash;
  $("#posPaidSuggest").hidden = !isCash;
  syncCodMethodRow();
  updatePosTotals();
}
// Hàng chọn shipper trả bằng tiền mặt hay chuyển khoản: chỉ hiện khi đang
// chọn COD. Đổi tab hóa đơn thì đồng bộ lại theo hóa đơn đang mở.
function syncCodMethodRow() {
  const row = $("#posCodMethodRow");
  if (row) row.hidden = posPayment !== "cod";
  $$("#posCodMethod .cod-method-btn").forEach((b) => b.classList.toggle("selected", b.dataset.cod === posCodMethod));
}

function newOrderCode() {
  const d = new Date();
  const base = "HD" + String(d.getFullYear()).slice(2) + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0");
  const orders = DB.get().orders || [];
  let n = orders.filter((o) => String(o.code || "").startsWith(base)).length + 1;
  let code;
  // Kiểm tra trùng với đơn hiện có + thêm hậu tố 2 chữ số ngẫu nhiên chống trùng khi 2 máy bán cùng lúc.
  do {
    const suffix = Math.floor(10 + Math.random() * 90);
    code = base + String(n).padStart(3, "0") + "-" + suffix;
    n++;
  } while (orders.some((o) => o.code === code));
  return code;
}
function renderPOS() {
  $("#posOrderCode").textContent = newOrderCode();
  renderPosCustomer();
  const db = DB.get();
  const q = $("#posSearch").value;
  const cat = $("#posCategoryFilter").value;
  const sel = $("#posCategoryFilter");
  const cur = sel.value;
  sel.innerHTML = `<option value="">Tất cả nhóm</option>` + db.categories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("");
  sel.value = cur || cat;
  const catName = {};
  db.categories.forEach((c) => { catName[c.id] = c.name; });
  const list = db.products
    .map((p, i) => ({ p, i }))
    .filter(({ p }) =>
      (!sel.value || p.categoryId === sel.value) &&
      matchKeywords([p.name, p.code, catName[p.categoryId]], q))
    .sort((a, b) => {
      // Còn hàng lên trước; trong mỗi nhóm thì mới nhất trước, theo thời
      // gian nhập/tạo hàng. Mặt hàng cũ chưa có createdAt thì lấy theo
      // thứ tự thêm vào (mới thêm nằm cuối mảng). Giỏ combo không có tồn
      // riêng nên luôn xếp ở nhóm còn hàng.
      const sa = posSellable(a.p) ? 0 : 1;
      const sb = posSellable(b.p) ? 0 : 1;
      if (sa !== sb) return sa - sb;
      const ta = a.p.createdAt || "";
      const tb = b.p.createdAt || "";
      if (ta !== tb) return tb.localeCompare(ta);
      return b.i - a.i;
    })
    .map(({ p }) => p);
  $("#posGrid").innerHTML = list.map((p) => {
    const out = !posSellable(p);
    const imgUrl = typeof safeImgUrl === "function" ? safeImgUrl(p.image) : "";
    return `<button class="pos-item${out ? " out" : ""}" data-id="${p.id}" type="button">
    <span class="thumb">${imgUrl ? `<img src="${esc(imgUrl)}" alt="">` : icon("image", 20, "ico-muted")}</span>
    <span class="pinfo">
      <span class="pname">${esc(p.name)}</span>
      <span class="pcode">Mã: ${esc(p.code)}</span>
      <span class="pprice">${fmt(p.price)}đ</span>
      ${p.isBundle ? `<span class="pstock" style="color:var(--blue);font-weight:700">Combo — chọn thành phần lúc bán</span>` : out ? `<span class="pstock" style="color:var(--red);font-weight:700">Hết hàng</span>` : `<span class="pstock">Tồn: ${p.stock} ${esc(p.unit)}</span>`}
    </span>
  </button>`; }).join("") || `<p class="muted" style="grid-column:1/-1">Không có mặt hàng nào khớp tìm kiếm.</p>`;
  renderPosCart();
}
// Nút "Làm mới hàng hóa" ở quầy Bán hàng: tải lại toàn bộ dữ liệu từ
// Firestore để nhân viên thấy ngay hàng admin vừa nhập mới / đổi giá /
// đổi nhóm, không cần đăng xuất hay tải lại trang. Hóa đơn đang bán
// không mất (giỏ hàng nằm trong bộ nhớ riêng, DB.reload chỉ thay dữ
// liệu hàng hóa). Ô tìm kiếm và nhóm đang chọn được giữ nguyên.
async function refreshPosProducts() {
  const btn = $("#posRefreshBtn");
  const label = btn ? btn.innerHTML : "";
  if (btn) {
    // Khóa chiều rộng nút trước khi đổi chữ: chữ "Đang tải…" ngắn hơn
    // chữ "Làm mới hàng hóa" nên không khóa thì nút sẽ bị thu nhỏ lại.
    // Nút chỉ mờ đi (disabled) + hiện đồng hồ cát + chữ Đang tải.
    btn.style.minWidth = btn.offsetWidth + "px";
    btn.disabled = true;
    btn.innerHTML = icon("loader", 15, "ico-spin") + " Đang tải…";
  }
  try {
    // Chỉ tải lại đúng hàng hóa & nhóm hàng thay vì tải lại toàn bộ 10 collection.
    await DB.reloadCollections(["products", "categories"]);
    renderPOS();
    notify("Đã cập nhật hàng hóa mới nhất.");
  } catch (e) {
    notify("Không tải được dữ liệu mới. Kiểm tra mạng rồi thử lại.");
  }
  if (btn) { btn.disabled = false; btn.style.minWidth = ""; btn.innerHTML = label; }
}
// Chia số lượng theo từng lô (v63): mỗi dòng hàng ghi nhớ số lượng đã lấy
// ở từng lô (lotQtys: {lotId: qty}); tổng dòng = tổng các lô. Mặc định lấy
// ở lô sắp hết hạn trước (FEFO) — đúng kiểu trừ kho hiện tại.
function lotOf(p, lotId) {
  if (!p || !lotId) return null;
  return ((p.lots || []).find((l) => l.id === lotId)) || null;
}
function lotQtyOf(p, lotId) {
  const lot = lotOf(p, lotId);
  return lot ? (parseFloat(lot.qty) || 0) : (p ? (p.stock || 0) : 0);
}
function lotCodeOf(p, lotId) {
  const lot = lotOf(p, lotId);
  return lot ? lot.code : "";
}
function lotQtyAllocated(it, lotId) {
  return (it.lotQtys && it.lotQtys[lotId]) ? fmtQty(it.lotQtys[lotId]) : 0;
}
function lotQtyAvail(p, it, lotId) {
  // Số còn có thể lấy thêm ở lô này = tồn lô − đã lấy ở dòng này.
  return fmtQty(lotQtyOf(p, lotId) - lotQtyAllocated(it, lotId));
}
function lotQtyTotal(p) {
  return ((p && p.lots) || []).reduce((s, l) => s + (parseFloat(l.qty) || 0), 0);
}
function syncLotQty(it) {
  // Tổng dòng = tổng số lượng các lô (hàng có lô); hàng không lô giữ nguyên.
  if (!it.lotQtys) return;
  it.qty = fmtQty(Object.values(it.lotQtys).reduce((s, q) => s + (parseFloat(q) || 0), 0));
}
function sortedLots(p) {
  // Các lô xếp theo HSD sớm trước (lô không HSD xếp sau cùng).
  return ((p && p.lots) || []).slice().sort((a, b) => String(a.expiryDate || "9999").localeCompare(String(b.expiryDate || "9999")));
}
function allocFEFO(p, it, total) {
  // Chia tổng số lượng cần bán theo FEFO: lấp đầy lô HSD sớm trước, lô
  // sau chỉ lấy phần còn thiếu. Vượt tổng tồn các lô thì lấy hết.
  const q = {};
  let left = fmtQty(total);
  for (const l of sortedLots(p)) {
    if (left <= 0) break;
    const take = Math.min(parseFloat(l.qty) || 0, left);
    if (take > 0) q[l.id] = fmtQty(take);
    left = fmtQty(left - take);
  }
  it.lotQtys = q;
  syncLotQty(it);
  return it.qty;
}
// Ô số lượng từng lô dưới dòng hàng: mỗi lô 1 dòng nhỏ — mã lô + HSD +
// số còn lấy được, kèm ô nhập số lượng lấy ở lô đó (VD: Lô A lấy 2,
// Lô 2 lấy 1).
function lotQtyHTML(it, i) {
  if (it.isBundle) return "";
  const p = DB.get().products.find((x) => x.id === it.productId);
  if (!p || !Array.isArray(p.lots) || !p.lots.length) return "";
  const lots = sortedLots(p).filter((l) => (parseFloat(l.qty) || 0) > 0 || lotQtyAllocated(it, l.id) > 0);
  if (!lots.length) return "";
  const step = compQtyStep(it.unit).step;
  return `<div class="lot-qtys">${lots.map((l) => {
    const al = lotQtyAllocated(it, l.id);
    return `<div class="lot-qty-row"><span class="lot-qty-info"><span class="lot-qty-name">${esc(l.code)} · HSD ${fmtHSD(l.expiryDate)}</span><span class="lot-qty-left">Còn ${fmtQty(lotQtyAvail(p, it, l.id))} ${esc(it.unit)}</span></span>
      <span class="qty-group">
        <button class="qty-btn" data-lotdec="${i}:${l.id}" type="button">−</button>
        <input class="qty-input" data-lotqty="${i}:${l.id}" type="number" min="0" step="${step}" value="${fmtQty(al)}">
        <button class="qty-btn" data-lotinc="${i}:${l.id}" type="button">+</button>
      </span></div>`;
  }).join("")}</div>`;
}
function renderPosCart() {
  const box = $("#posLines");
  // Dòng hàng có lô luôn có lotQtys: dòng chưa có thì chia số lượng hiện
  // tại theo FEFO (VD: dòng thêm từ trước khi có lô).
  for (const it of posCart) {
    if (it.isBundle || it.lotQtys) continue;
    const p = DB.get().products.find((x) => x.id === it.productId);
    if (p && Array.isArray(p.lots) && p.lots.length) {
      it.lotQtys = {};
      if (it.qty > 0) allocFEFO(p, it, it.qty);
    }
  }
  box.innerHTML = posCart.map((it, i) => `<div class="pos-line">
    <div class="ln-top"><span><b>${esc(it.name)}</b>${it.isBundle ? ` <span class="badge badge-blue">Combo</span>` : ""}<br><span class="muted">${fmt(it.price)}đ / ${esc(it.unit)}</span></span>
    <b>${fmt(Math.max(0, it.price * it.qty - (it.discount || 0)))}đ</b></div>
    ${it.isBundle ? `<div class="bundle-comps">${(it.components || []).map((c, j) => `<div class="bundle-comp"><span>↳ ${esc(c.name)} — ${fmtQty(c.qty)} ${esc(c.unit)}</span><b class="comp-amt">${fmt(compAmount(c))}đ</b><button class="btn btn-ghost btn-sm" data-comp-rm="${i}:${j}" type="button" style="color:var(--red)">✕</button></div>`).join("")}<button class="btn btn-outline btn-sm" data-comp-add="${i}" type="button">＋ Thêm thành phần</button>${(it.components || []).length ? `<div class="bundle-total"><span>TỔNG</span><b>${fmt(bundleCompsTotal(it))}đ</b></div>` : ""}</div>` : ""}
    ${lotQtyHTML(it, i)}
    <div class="ln-ctl">
      <span class="qty-group">
        <button class="qty-btn" data-i="${i}" data-d="-1" type="button">−</button>
        <input class="qty-input" data-qty="${i}" type="number" min="0" step="${compQtyStep(it.unit).step}" value="${fmtQty(it.qty)}">
        <button class="qty-btn" data-i="${i}" data-d="1" type="button">+</button>
      </span>
      <span class="ln-actions">
        <button class="btn btn-outline btn-sm" data-disc="${i}" type="button">Giảm giá${it.discount ? `: −${fmt(it.discount)}đ` : ""}</button>
        <button class="btn btn-ghost btn-sm" data-rm="${i}" type="button" style="color:var(--red)">✕</button>
      </span>
    </div></div>`).join("") || `<p class="muted">Chưa có sản phẩm nào. Chạm vào mặt hàng để thêm.</p>`;
  updatePosTotals();
  renderPosInvTabs();
}
function posTotals() {
  let sub = 0;
  for (const it of posCart) sub += Math.max(0, it.price * it.qty - (it.discount || 0));
  const dv = posDiscountType === "percent" ? readPercentField($("#posDiscountValue")) : readMoneyField($("#posDiscountValue"));
  const disc = posDiscountType === "percent" ? sub * Math.min(100, dv) / 100 : Math.min(sub, dv);
  const ship = readMoneyField($("#posShipping"));
  return { sub, disc, ship, total: Math.max(0, sub - disc + ship) };
}
function updatePosTotals() {
  const t = posTotals();
  // Khách đưa tự theo Tổng tiền khi đang ở Tiền mặt và nhân viên chưa tự
  // nhập số khác; Chuyển khoản luôn đủ tiền.
  if (posPayment === "cash" && !posPaidManual) $("#posPaid").value = fmt(t.total);
  if (posPayment === "transfer" || posPayment === "cod") $("#posPaid").value = fmt(t.total);
  $("#posSubtotal").textContent = fmt(t.sub) + "đ";
  $("#posTotal").textContent = fmt(t.total) + "đ";
  const paid = readMoneyField($("#posPaid"));
  $("#posChange").textContent = fmt(Math.max(0, paid - t.total)) + "đ";
  renderPaidSuggest(t.total);
  syncShipPaidRow();
}
// Ô tích "Đã trả shipper" ở POS: chỉ hiện khi có phí ship và không phải
// COD (COD thì shipper đã giữ phí ship, cửa hàng không trả gì thêm).
// Mặc định tích sẵn vì Sếp trả shipper ngay từng đơn; bỏ tích thì đơn
// lưu xong không tạo phiếu chi hộ — nhân viên tự tạo phiếu ở Sổ quỹ sau.
function syncShipPaidRow() {
  const t = posTotals();
  const row = $("#posShipPaidRow");
  const show = t.ship > 0 && posPayment !== "cod";
  row.hidden = !show;
  if (show) $("#posShipPaidAmt").textContent = fmt(t.ship) + "đ";
}
$("#posShipPaid").addEventListener("change", (e) => { posShipPaid = e.target.checked; });
// Gợi ý số tiền chẵn lớn hơn Tổng tiền một chút để nhân viên chọn nhanh.
// Theo mệnh giá 50.000 / 100.000 / 200.000 / 500.000 (VD bill 221.000đ gợi
// ý 250.000 / 300.000 / 400.000 / 500.000); số lẻ nhỏ nhân viên tự tính.
function renderPaidSuggest(total) {
  const box = $("#posPaidSuggest");
  if (posPayment !== "cash" || total <= 0) { box.hidden = true; box.innerHTML = ""; return; }
  const dens = [50000, 100000, 200000, 500000, 1000000];
  const vals = [];
  for (const d of dens) {
    const v = Math.ceil(total / d) * d;
    if (v > total && !vals.includes(v)) vals.push(v);
    if (vals.length >= 4) break;
  }
  if (!vals.length) vals.push(Math.ceil((total + 100000) / 50000) * 50000);
  box.hidden = false;
  box.innerHTML = vals.map((v) => `<button type="button" class="suggest-chip" data-amt="${v}">${fmt(v)}</button>`).join("");
}
$("#posPaidSuggest").addEventListener("click", (e) => {
  const b = e.target.closest(".suggest-chip");
  if (!b) return;
  $("#posPaid").value = fmt(+b.dataset.amt);
  posPaidManual = true;
  updatePosTotals();
});
$("#posSearch").addEventListener("input", () => renderPOS());
$("#posCategoryFilter").addEventListener("change", () => renderPOS());
$("#posRefreshBtn").addEventListener("click", refreshPosProducts);
$("#posDiscountValue").addEventListener("input", () => {
  if (posDiscountType === "amount") fmtMoneyField($("#posDiscountValue"));
  updatePosTotals();
});
$("#posShipping").addEventListener("input", () => { fmtMoneyField($("#posShipping")); updatePosTotals(); });
$("#posPaid").addEventListener("input", () => { fmtMoneyField($("#posPaid")); posPaidManual = true; updatePosTotals(); });
$("#posDiscountTypeSeg").addEventListener("click", (e) => {
  const b = e.target.closest(".seg-btn");
  if (!b) return;
  const dvEl = $("#posDiscountValue");
  // Đổi chế độ: đọc số theo chế độ cũ rồi hiển thị lại theo chế độ mới
  // (VNĐ thì có dấu chấm, % thì số trần).
  const cur = posDiscountType === "percent" ? readPercentField(dvEl) : readMoneyField(dvEl);
  posDiscountType = b.dataset.t;
  $$("#posDiscountTypeSeg .seg-btn").forEach((x) => x.classList.toggle("selected", x === b));
  dvEl.value = posDiscountType === "amount" ? fmt(cur) : String(cur);
  updatePosTotals();
});
$("#posPayBoxes").addEventListener("click", (e) => {
  const b = e.target.closest(".pay-box");
  if (b) setPosPayment(b.dataset.pay);
});
$("#posCodMethod").addEventListener("click", (e) => {
  const b = e.target.closest(".cod-method-btn");
  if (!b) return;
  posCodMethod = b.dataset.cod === "transfer" ? "transfer" : "cash";
  syncCodMethodRow();
});

// Hàng cân (đơn vị Kg) là trái cây: tồn dưới 1 Kg vẫn bán lẻ 0,xx Kg
// được. Hàng đếm (Cái, Hộp, Chai, Hũ, Bì...) phải bán theo từng đơn vị
// nên tồn dưới 1 là không bán được. Giỏ combo không có tồn riêng.
function posWeighed(unit) { return /kg/i.test(String(unit || "").trim()); }
function posSellable(p) {
  if (p.isBundle) return true;
  const stock = p.stock || 0;
  return posWeighed(p.unit) ? stock > 0 : stock >= 1;
}
// Thêm 1 mặt hàng vào hóa đơn (dùng chung cho chạm vào lưới hàng và quét mã vạch).
function addProductToCart(p) {
  const ex = posCart.find((it) => it.productId === p.id && it.unit === p.unit);
  if (ex) {
    // Giỏ combo không có tồn riêng nên không giới hạn số lượng theo tồn.
    // Hàng có lô: +1 vào lô HSD sớm nhất còn hàng (FEFO), không trừ sang
    // lô khác; hết cả các lô thì báo. Hàng cân còn dưới 1 Kg thì + hết
    // phần còn lại của lô, không + vượt tồn.
    if (!p.isBundle) {
      if (ex.lotQtys) {
        const target = sortedLots(p).find((l) => lotQtyAvail(p, ex, l.id) > 0);
        if (!target) { notify(`"${p.name}" đã hết hàng ở các lô.`); return false; }
        const add = posWeighed(p.unit) ? Math.min(1, lotQtyAvail(p, ex, target.id)) : 1;
        ex.lotQtys[target.id] = fmtQty(lotQtyAllocated(ex, target.id) + add);
        syncLotQty(ex);
      } else if (posWeighed(p.unit)) {
        // Hàng cân: chạm thêm thì +1 Kg, còn dưới 1 Kg thì lấy hết phần
        // còn lại; đã lấy hết tồn thì báo.
        if (ex.qty >= (p.stock || 0)) { notify(`Chỉ còn ${p.stock} ${p.unit} trong kho.`); return false; }
        ex.qty = fmtQty(Math.min(ex.qty + 1, p.stock || 0));
      } else {
        if (ex.qty + 1 > (p.stock || 0)) { notify(`Chỉ còn ${p.stock} ${p.unit} trong kho.`); return false; }
        ex.qty = fmtQty(ex.qty + 1);
      }
    } else {
      ex.qty = fmtQty(ex.qty + 1);
    }
  } else {
    if (!posSellable(p)) { notify(`"${p.name}" đã hết hàng.`); return false; }
    // Dòng mới: mặc định lấy 1, chia theo lô FEFO; hàng cân còn dưới
    // 1 Kg thì lấy hết phần còn lại để không vượt tồn.
    const startQty = p.isBundle ? 1 : Math.min(1, p.stock || 1);
    const lot = DB.fefoLot(p);
    const line = { productId: p.id, name: p.name, unit: p.unit, qty: startQty, price: p.price, costPrice: p.costPrice, discount: 0, isBundle: !!p.isBundle, components: [] };
    if (!p.isBundle && lot) allocFEFO(p, line, startQty);
    posCart.push(line);
  }
  renderPosCart();
  return true;
}
$("#posGrid").addEventListener("click", (e) => {
  const btn = e.target.closest(".pos-item");
  if (!btn) return;
  const p = DB.get().products.find((x) => x.id === btn.dataset.id);
  if (!p) return;
  // Điện thoại: chọn hàng xong là chuyển sang cửa sổ hóa đơn.
  if (addProductToCart(p) && isMobilePos()) setPosMobileView("bill");
});
// Thanh tìm hàng phía trên hóa đơn (điện thoại): bấm là quay lại danh sách hàng.
$("#posBillSearch").addEventListener("click", () => {
  setPosMobileView("pick");
  setTimeout(() => $("#posSearch").focus(), 50);
});
$("#posLines").addEventListener("click", (e) => {
  const q = e.target.closest("[data-d]");
  if (q) {
    const it = posCart[+q.dataset.i];
    const p = DB.get().products.find((x) => x.id === it.productId);
    if (!it.isBundle && it.lotQtys && p) {
      // Hàng chia theo lô: + thì lấy thêm 1 ở lô HSD sớm nhất còn hàng;
      // − thì bớt 1 ở lô HSD muộn nhất đang lấy.
      if (+q.dataset.d > 0) {
        const target = sortedLots(p).find((l) => lotQtyAvail(p, it, l.id) > 0);
        if (!target) { notify(`"${it.name}" đã hết hàng ở các lô.`); renderPosCart(); return; }
        const add = posWeighed(it.unit) ? Math.min(1, lotQtyAvail(p, it, target.id)) : 1;
        it.lotQtys[target.id] = fmtQty(lotQtyAllocated(it, target.id) + add);
      } else {
        const target = sortedLots(p).reverse().find((l) => lotQtyAllocated(it, l.id) > 0);
        if (target) {
          const v = fmtQty(lotQtyAllocated(it, target.id) - 1);
          if (v <= 0) delete it.lotQtys[target.id];
          else it.lotQtys[target.id] = v;
        }
      }
      syncLotQty(it);
    } else {
      it.qty = fmtQty(it.qty + +q.dataset.d);
      // Giỏ combo không có tồn riêng: không giới hạn số lượng theo tồn kho.
      if (!it.isBundle) {
        const cap = p ? p.stock : 99;
        if (it.qty > cap) {
          notify(`Chỉ còn ${p ? p.stock : 99} ${p ? p.unit : ""} trong kho.`);
          it.qty = fmtQty(cap);
        }
      }
    }
    // Số lượng nhỏ nhất là 0: bấm − ở 1 thì về 0 và giữ dòng hàng lại,
    // bấm − tiếp vẫn là 0, không xóa hàng khỏi hóa đơn.
    if (it.qty < 0) it.qty = 0;
    if (it.qty === 0) it.discount = 0;
    renderPosCart(); return;
  }
  const li = e.target.closest("[data-lotinc]");
  if (li) {
    const [ci, lotId] = li.dataset.lotinc.split(":");
    const it = posCart[+ci];
    const p = DB.get().products.find((x) => x.id === it.productId);
    const step = parseFloat(compQtyStep(it.unit).step);
    const cur = lotQtyAllocated(it, lotId);
    const cap = lotQtyOf(p, lotId);
    if (fmtQty(cur + step) > fmtQty(cap)) { notify(`Lô ${lotCodeOf(p, lotId)} chỉ còn ${fmtQty(cap)} ${it.unit}.`); renderPosCart(); return; }
    if (!it.lotQtys) it.lotQtys = {};
    it.lotQtys[lotId] = fmtQty(cur + step);
    syncLotQty(it);
    renderPosCart(); return;
  }
  const ld = e.target.closest("[data-lotdec]");
  if (ld) {
    const [ci, lotId] = ld.dataset.lotdec.split(":");
    const it = posCart[+ci];
    const step = parseFloat(compQtyStep(it.unit).step);
    const cur = lotQtyAllocated(it, lotId);
    const v = fmtQty(cur - step);
    if (!it.lotQtys) it.lotQtys = {};
    if (v <= 0) delete it.lotQtys[lotId];
    else it.lotQtys[lotId] = v;
    syncLotQty(it);
    renderPosCart(); return;
  }
  const ca = e.target.closest("[data-comp-add]");
  if (ca) { openComponentPicker(+ca.dataset.compAdd); return; }
  const cr = e.target.closest("[data-comp-rm]");
  if (cr) {
    const [ci, cj] = cr.dataset.compRm.split(":").map(Number);
    posCart[ci].components.splice(cj, 1);
    renderPosCart(); return;
  }
  const rm = e.target.closest("[data-rm]");
  if (rm) { posCart.splice(+rm.dataset.rm, 1); renderPosCart(); return; }
  const dc = e.target.closest("[data-disc]");
  if (dc) { openItemDiscountModal(+dc.dataset.disc); return; }
});
// Nhập trực tiếp số lượng từng lô và số lượng chung của dòng (kể cả số lẻ
// từng gam, VD 2.366 Kg). Gõ tổng dòng thì chia lại theo FEFO.
$("#posLines").addEventListener("change", (e) => {
  const lq = e.target.closest("[data-lotqty]");
  if (lq) {
    const [ci, lotId] = lq.dataset.lotqty.split(":");
    const it = posCart[+ci];
    const p = DB.get().products.find((x) => x.id === it.productId);
    let v = parseFloat(lq.value);
    if (isNaN(v) || v < 0) v = 0;
    const cap = lotQtyOf(p, lotId);
    if (v > cap) { notify(`Lô ${lotCodeOf(p, lotId)} chỉ còn ${fmtQty(cap)} ${it.unit}.`); v = cap; }
    if (!it.lotQtys) it.lotQtys = {};
    if (fmtQty(v) <= 0) delete it.lotQtys[lotId];
    else it.lotQtys[lotId] = fmtQty(v);
    syncLotQty(it);
    if (it.qty === 0) it.discount = 0;
    renderPosCart();
    return;
  }
  const inp = e.target.closest("[data-qty]");
  if (!inp) return;
  const it = posCart[+inp.dataset.qty];
  const p = DB.get().products.find((x) => x.id === it.productId);
  let v = parseFloat(inp.value);
  if (isNaN(v) || v < 0) v = 0;
  if (!it.isBundle && p) {
    if (it.lotQtys) {
      // Hàng chia theo lô: gõ tổng thì chia lại theo FEFO, tối đa bằng
      // tổng tồn các lô.
      const total = lotQtyTotal(p);
      if (v > total) { notify(`Chỉ còn ${fmtQty(total)} ${p.unit} trong kho (cộng các lô).`); v = total; }
      allocFEFO(p, it, v);
    } else {
      if (v > (p.stock || 0)) { notify(`Chỉ còn ${p.stock} ${p.unit} trong kho.`); v = p.stock; }
      it.qty = fmtQty(v);
    }
  } else {
    it.qty = fmtQty(v);
  }
  if (it.qty === 0) it.discount = 0;
  renderPosCart();
});
// Cửa sổ giảm giá từng món: nút VNĐ / % như dòng Giảm giá hóa đơn.
let itemDiscType = "amount";
function openItemDiscountModal(idx) {
  const it = posCart[idx];
  if (!it) return;
  const lineTotal = it.price * it.qty;
  itemDiscType = "amount";
  const card = openModal(`<h3>Giảm giá — ${esc(it.name)}</h3>
    <p class="muted">Đơn giá ${fmt(it.price)}đ × ${fmtQty(it.qty)} ${esc(it.unit)} = <b>${fmt(lineTotal)}đ</b>. Giảm tối đa ${fmt(lineTotal)}đ.</p>
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
      <span>Số tiền giảm / % giảm</span>
      <span class="inline-ctl">
        <span class="seg-toggle" id="itemDiscTypeSeg"><button type="button" class="seg-btn selected" data-t="amount">VNĐ</button><button type="button" class="seg-btn" data-t="percent">%</button></span>
        <input id="itemDiscValue" type="text" inputmode="numeric" value="${fmt(it.discount || 0)}" class="mini-input">
      </span>
    </div>
    <div class="modal-actions">
      <button type="button" class="btn btn-outline" id="itemDiscCancel">Hủy</button>
      <button type="button" class="btn btn-primary" id="itemDiscSave">Áp dụng</button>
    </div>`);
  $("#itemDiscTypeSeg", card).addEventListener("click", (e) => {
    const b = e.target.closest(".seg-btn");
    if (!b) return;
    const vEl = $("#itemDiscValue", card);
    const cur = itemDiscType === "percent" ? readPercentField(vEl) : readMoneyField(vEl);
    itemDiscType = b.dataset.t;
    $$("#itemDiscTypeSeg .seg-btn", card).forEach((x) => x.classList.toggle("selected", x === b));
    vEl.value = itemDiscType === "amount" ? fmt(cur) : String(cur);
  });
  $("#itemDiscValue", card).addEventListener("input", () => {
    if (itemDiscType === "amount") fmtMoneyField($("#itemDiscValue", card));
  });
  $("#itemDiscCancel", card).onclick = () => closeModal();
  $("#itemDiscSave", card).onclick = () => {
    const v = itemDiscType === "percent" ? readPercentField($("#itemDiscValue", card)) : readMoneyField($("#itemDiscValue", card));
    let disc = 0;
    if (itemDiscType === "percent") {
      if (v < 0 || v > 100) { notify("Phần trăm giảm phải từ 0 đến 100."); return; }
      disc = Math.round(lineTotal * v / 100);
    } else {
      if (v < 0 || v > lineTotal) { notify("Số tiền giảm chưa hợp lệ."); return; }
      disc = v;
    }
    it.discount = disc;
    closeModal(); renderPosCart();
  };
}
/* ----- Giỏ combo: chọn thành phần lúc bán ----- */
// Gộp nhu cầu thành phần của cả đơn theo mặt hàng (nhiều giỏ có thể dùng
// chung 1 loại trái). Trả về Map productId -> {qty, name, unit}.
function aggregateComponents(lines) {
  const need = new Map();
  for (const it of lines || []) {
    if (!it.isBundle) continue;
    for (const c of it.components || []) {
      const e = need.get(c.productId) || { qty: 0, name: c.name, unit: c.unit };
      // Số lượng làm tròn 3 số lẻ như fmtQty để khỏi sai số float
      // (VD 1.2 × 3 ra 3.5999999999999996 thay vì 3.6).
      e.qty = Math.round((e.qty + (c.qty || 0) * it.qty) * 1000) / 1000;
      need.set(c.productId, e);
    }
  }
  return need;
}
// Chốt ảnh thành phần của 1 dòng giỏ để lưu vào đơn: tên/đơn vị/số lượng
// theo 1 giỏ + giá vốn từng thành phần tại lúc bán.
function snapshotBundleComponents(it, db) {
  const components = (it.components || []).map((c) => {
    const cp = db.products.find((x) => x.id === c.productId);
    return { productId: c.productId, name: c.name, unit: c.unit, qty: c.qty, costPrice: cp ? cp.costPrice || 0 : 0 };
  });
  const unitCost = components.reduce((s, c) => s + (c.costPrice || 0) * (c.qty || 0), 0);
  return { components, unitCost };
}
// Số tiền 1 thành phần đóng góp vào giỏ = số lượng × giá bán lẻ của nó
// (để nhân viên đối chiếu với giá giỏ lúc chọn). Giá vốn chốt riêng vào
// đơn lúc lưu (snapshotBundleComponents) để tính lãi.
function compAmount(c) {
  const p = DB.get().products.find((x) => x.id === c.productId);
  return Math.round((c.qty || 0) * (p ? p.price || 0 : 0));
}
function bundleCompsTotal(it) {
  return (it.components || []).reduce((s, c) => s + compAmount(c), 0);
}
// Bước nhảy ô số lượng lúc chọn thành phần: hàng cân (Kg) chỉnh từng 0.1
// (0.3, 0.6, 0.8, 1.2...), hàng đếm (Hộp, Cái...) chỉnh từng 1. min =
// bước nhảy nên nút xuống không về 0 được (0 là số lượng không hợp lệ).
function compQtyStep(unit) {
  const weighed = posWeighed(unit);
  return { step: weighed ? "0.1" : "1", min: weighed ? "0.1" : "1" };
}
// Cửa sổ chọn thành phần cho 1 giỏ: tìm hàng (trừ giỏ combo khác, trừ hàng
// hết kho), nhập số lượng, bấm Thêm — giữ cửa sổ mở để thêm tiếp nhiều
// thành phần, bấm Xong để quay lại hóa đơn.
function openComponentPicker(idx) {
  const it = posCart[idx];
  if (!it || !it.isBundle) return;
  it.components = it.components || [];
  const card = openModal(`<h3>Thêm thành phần — ${esc(it.name)}</h3>
    <p class="muted">Giỏ × ${fmtQty(it.qty)} ${esc(it.unit)} · số lượng tính theo 1 giỏ, app tự nhân với số giỏ lúc bán.</p>
    <input id="compSearch" type="search" placeholder="Tìm mặt hàng (tên, mã)…" autocomplete="off">
    <div id="compResults" style="margin-top:4px"></div>
    <div id="compPicked" style="margin-top:10px"></div>
    <div id="compAdded" style="margin-top:12px"></div>
    <div class="modal-actions"><button type="button" class="btn btn-primary" id="compDone">Xong</button></div>`);
  let picked = null;
  function drawAdded() {
    $("#compAdded", card).innerHTML = it.components.length
      ? `<b>Đã thêm:</b>` + it.components.map((c, j) => `<div class="bundle-comp"><span>↳ ${esc(c.name)} — ${fmtQty(c.qty)} ${esc(c.unit)}</span><b class="comp-amt">${fmt(compAmount(c))}đ</b><button class="btn btn-ghost btn-sm" data-crm="${j}" type="button" style="color:var(--red)">✕</button></div>`).join("")
        + `<div class="bundle-total"><span>Tổng thành phần (1 giỏ)</span><b>${fmt(bundleCompsTotal(it))}đ</b></div>`
        + `<div class="bundle-total"><span>Giá giỏ</span><b>${fmt(it.price)}đ</b></div>`
      : `<p class="muted">Chưa thêm thành phần nào.</p>`;
  }
  function drawResults(q) {
    const db = DB.get();
    const catName = {};
    db.categories.forEach((c) => { catName[c.id] = c.name; });
    const list = db.products.filter((p) => !p.isBundle && (p.stock || 0) > 0 &&
      matchKeywords([p.name, p.code, catName[p.categoryId]], q)).slice(0, 8);
    $("#compResults", card).innerHTML = list.map((p) => `<button type="button" class="comp-pick" data-id="${p.id}">${esc(p.name)} — ${fmt(p.price)}đ · Tồn: ${fmtQty(p.stock)} ${esc(p.unit)}</button>`).join("")
      || `<p class="muted">Không tìm thấy mặt hàng còn hàng.</p>`;
  }
  function drawPicked() {
    const box = $("#compPicked", card);
    if (!picked) { box.innerHTML = ""; return; }
    const { step: compStep, min: compMin } = compQtyStep(picked.unit);
    box.innerHTML = `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
      <b style="flex:1">${esc(picked.name)}</b>
      <input id="compQty" type="number" min="${compMin}" step="${compStep}" value="1" class="mini-input" style="width:90px;text-align:right">
      <span>${esc(picked.unit)}</span>
      <b id="compAmt" style="white-space:nowrap">${fmt(picked.price || 0)}đ</b>
      <button type="button" class="btn btn-primary btn-sm" id="compAddBtn">Thêm</button>
    </div>`;
    const qEl = $("#compQty", card);
    const amtEl = $("#compAmt", card);
    qEl.addEventListener("input", () => {
      const q = parseFloat(qEl.value) || 0;
      amtEl.textContent = fmt(Math.round(q * (picked.price || 0))) + "đ";
    });
    $("#compAddBtn", card).onclick = () => {
      const qty = parseFloat($("#compQty", card).value);
      if (!qty || qty <= 0) { notify("Nhập số lượng thành phần lớn hơn 0."); return; }
      // Đủ hàng cho cả hóa đơn: đã chọn ở các dòng khác + thêm lần này.
      const reserved = aggregateComponents(posCart).get(picked.id)?.qty || 0;
      const need = reserved + qty * it.qty;
      if (need > (picked.stock || 0)) { notify(`Không đủ "${picked.name}" (cần ${fmtQty(need)} ${picked.unit}, còn ${picked.stock} ${picked.unit}).`); return; }
      const ex = it.components.find((c) => c.productId === picked.id);
      if (ex) ex.qty = fmtQty(ex.qty + qty);
      else it.components.push({ productId: picked.id, name: picked.name, unit: picked.unit, qty: fmtQty(qty) });
      picked = null;
      drawPicked(); drawAdded(); renderPosCart();
      const s = $("#compSearch", card);
      if (s) { s.value = ""; s.focus(); drawResults(""); }
    };
  }
  drawAdded(); drawResults("");
  $("#compSearch", card).addEventListener("input", (e) => drawResults(e.target.value.trim().toLowerCase()));
  $("#compResults", card).addEventListener("click", (e) => {
    const b = e.target.closest(".comp-pick");
    if (!b) return;
    picked = DB.get().products.find((x) => x.id === b.dataset.id);
    drawPicked();
    const q = $("#compQty", card);
    if (q) q.focus();
  });
  $("#compAdded", card).addEventListener("click", (e) => {
    const b = e.target.closest("[data-crm]");
    if (!b) return;
    it.components.splice(+b.dataset.crm, 1);
    drawAdded(); renderPosCart();
  });
  $("#compDone", card).onclick = () => { closeModal(); renderPosCart(); };
}
/* ---------- Tìm khách hàng ở đầu hóa đơn + thêm khách mới ---------- */
$("#posCustSearch").addEventListener("input", (e) => {
  const q = e.target.value.trim();
  const box = $("#posCustResults");
  if (!q) { box.hidden = true; box.innerHTML = ""; return; }
  const db = DB.get();
  // Tìm theo tên, SĐT, mã khách và cả địa chỉ — đa từ khóa.
  const list = db.customers.filter((c) => matchKeywords([c.name, c.phone, c.code, c.address], q)).slice(0, 6);
  box.innerHTML = list.map((c) => `<button type="button" data-cid="${c.id}">${esc(c.name)}${c.phone ? " — " + esc(c.phone) : ""}${(c.debt || 0) > 0 ? ` <span style="color:var(--red)">(nợ ${fmt(c.debt)}đ)</span>` : ""}${c.address ? `<br><span class="muted" style="font-size:12.5px">${esc(c.address)}</span>` : ""}</button>`).join("")
    + `<button type="button" class="add-new" data-add="${esc(e.target.value.trim())}">＋ Thêm khách mới "${esc(e.target.value.trim())}"</button>`;
  box.hidden = false;
  $$("[data-cid]", box).forEach((b) => (b.onclick = () => { posCustomer = db.customers.find((x) => x.id === b.dataset.cid); box.hidden = true; e.target.value = ""; renderPOS(); }));
  const addBtn = $("[data-add]", box);
  if (addBtn) addBtn.onclick = () => { box.hidden = true; e.target.value = ""; openPosQuickAddCustomer(addBtn.dataset.add); };
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".pos-cust")) { const box = $("#posCustResults"); if (box) box.hidden = true; }
});
$("#posCustClear").addEventListener("click", () => { posCustomer = null; renderPOS(); });

function openPosQuickAddCustomer(prefill) {
  const looksPhone = /^[0-9+][0-9\s.]*$/.test((prefill || "").trim());
  const card = openModal(`<h3>Thêm khách hàng mới</h3>
    <form id="posCustForm">
      <label>Tên khách hàng<input name="name" type="text" required value="${esc(looksPhone ? "" : prefill || "")}"></label>
      <div class="form-row">
        <label>Số điện thoại<input name="phone" type="tel" value="${esc(looksPhone ? prefill || "" : "")}"></label>
        <label>Địa chỉ<input name="address" type="text"></label>
      </div>
      <div id="posCustDup" style="margin-top:10px"></div>
      <div class="modal-actions"><button type="button" class="btn btn-outline" id="pqCancel">Hủy</button>
      <button type="submit" class="btn btn-primary">Lưu khách hàng</button></div>
    </form>`);
  $("#pqCancel", card).onclick = () => closeModal();
  $("#posCustForm", card).onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const phone = (fd.get("phone") || "").trim();
    const name = (fd.get("name") || "").trim();
    const db = DB.get();
    // Trùng SĐT với khách đã lưu: hiện khách cũ ra, không tạo trùng.
    const dup = phone && findCustomerByPhone(db, phone);
    if (dup) {
      $("#posCustDup", card).innerHTML = `<div class="alert alert-warn">SĐT này đã có khách hàng: <b>${esc(dup.name)}</b>${dup.phone ? " — " + esc(dup.phone) : ""}${(dup.debt || 0) > 0 ? ` · đang nợ ${fmt(dup.debt)}đ` : ""}.<br>Chọn khách này cho hóa đơn thay vì tạo mới.</div>
      <div class="modal-actions" style="margin-top:10px"><button type="button" class="btn btn-primary" id="pqUseDup">Dùng khách này</button></div>`;
      $("#pqUseDup", card).onclick = () => { posCustomer = dup; closeModal(); renderPOS(); };
      return;
    }
    const item = { id: DB.uid("kh"), code: nextCustomerCode(db), name, phone, address: (fd.get("address") || "").trim(), note: "", debt: 0, totalBought: 0 };
    await DB.put("customers", item);
    posCustomer = item;
    closeModal(); renderPOS();
  };
}
$("#posClear").addEventListener("click", async () => {
  if (!posCart.length) return;
  if (await confirmBox("Xóa hóa đơn", "Xóa toàn bộ hóa đơn đang tính?")) { posCart = []; posCustomer = null; posPaidManual = false; renderPOS(); setPosMobileView("pick"); }
});

let posSaving = false;
async function saveOrder(printAfter) {
  if (posSaving) return;
  // Chỉ lưu các dòng có số lượng > 0 (dòng về 0 vẫn nằm trong hóa đơn để
  // Sếp bấm + lại, nhưng không tính vào đơn đã lưu).
  const sell = posCart.filter((it) => it.qty > 0);
  if (!sell.length) { notify("Chưa có sản phẩm nào trong hóa đơn."); return; }
  const db = DB.get();
  const t = posTotals();
  // Giỏ combo: mỗi giỏ phải có ít nhất 1 thành phần, và kho phải đủ cho
  // cả đơn (gộp theo mặt hàng vì nhiều giỏ có thể dùng chung 1 loại trái).
  for (const it of sell) {
    if (it.isBundle && !(it.components || []).length) { notify(`"${it.name}" chưa có thành phần nào. Bấm nút ＋ Thêm thành phần để chọn trái cây cho giỏ.`); return; }
  }
  const compNeed = aggregateComponents(sell);
  for (const [pid, need] of compNeed) {
    const cp = db.products.find((x) => x.id === pid);
    if (!cp || (cp.stock || 0) < need.qty) { notify(`Không đủ "${need.name}" để làm giỏ (cần ${fmtQty(need.qty)} ${need.unit}, còn ${cp ? cp.stock : 0} ${need.unit}).`); return; }
  }
  const payment = posPayment;
  const paid = readMoneyField($("#posPaid"));
  if (payment === "debt" && !posCustomer) { notify("Ghi nợ cần chọn khách hàng trước."); return; }
  if (payment !== "debt" && paid < t.total) {
    notify(`Khách chưa trả đủ tiền (thiếu ${fmt(t.total - paid)}đ). Chọn "Ghi nợ" nếu cho khách nợ, hoặc nhập đủ số tiền khách đưa.`);
    return;
  }
  // Kiểm tra tồn kho lần cuối (giỏ combo không có tồn riêng — kho thành
  // phần đã kiểm ở trên nên bỏ qua dòng giỏ ở đây). Hàng chia theo lô:
  // kiểm từng lô đã lấy, lô nào thiếu thì báo rõ — không tự trừ sang
  // lô khác.
  for (const it of sell) {
    if (it.isBundle) continue;
    const p = db.products.find((x) => x.id === it.productId);
    if (!p) { notify(`"${it.name}" không đủ tồn kho.`); return; }
    if (it.lotQtys && Object.keys(it.lotQtys).length) {
      for (const [lotId, q] of Object.entries(it.lotQtys)) {
        const lq = lotQtyOf(p, lotId);
        if (fmtQty(q) > fmtQty(lq)) { notify(`"${it.name}" — lô ${lotCodeOf(p, lotId)} chỉ còn ${fmtQty(lq)} ${p.unit}, cần bán ${fmtQty(q)} ${p.unit}. Giảm số lượng ở lô đó rồi lưu lại.`); return; }
      }
    } else if (it.qty > (p.stock || 0)) { notify(`"${it.name}" không đủ tồn kho.`); return; }
  }
  posSaving = true;
  const saveBtn = $("#posSave"), printBtn = $("#posSavePrint");
  const oldSaveText = saveBtn ? saveBtn.textContent : "";
  const oldPrintText = printBtn ? printBtn.textContent : "";
  if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = "Đang lưu…"; }
  if (printBtn) { printBtn.disabled = true; printBtn.textContent = "Đang lưu…"; }
  try {
    const order = {
      id: DB.uid("hd"), code: newOrderCode(), date: todayStr(), time: new Date().toISOString(),
      customerId: posCustomer ? posCustomer.id : null,
      customerName: posCustomer ? posCustomer.name : "Khách lẻ",
      items: sell.map((it) => {
        const base = { productId: it.productId, name: it.name, unit: it.unit, qty: it.qty, price: it.price, discount: it.discount || 0 };
        // Chốt các lô đã bán vào đơn để xem lại đơn và hủy/trả hàng hoàn
        // đúng từng lô. Lô HSD sớm nhất giữ ở trường cũ (lotId/lotCode/
        // lotExpiry) để đơn cũ/mới đều đọc được.
        if (it.lotQtys && Object.keys(it.lotQtys).length) {
          const p = db.products.find((x) => x.id === it.productId);
          base.lots = Object.entries(it.lotQtys).map(([lotId, q]) => {
            const lot = lotOf(p, lotId);
            return { lotId, lotCode: lot ? lot.code : "", lotExpiry: lot ? (lot.expiryDate || null) : null, qty: fmtQty(q) };
          });
          base.lots.sort((a, b) => String(a.lotExpiry || "9999").localeCompare(String(b.lotExpiry || "9999")));
          base.lotId = base.lots[0].lotId;
          base.lotCode = base.lots[0].lotCode;
          base.lotExpiry = base.lots[0].lotExpiry;
        }
        if (it.isBundle) {
          // Chốt thành phần + giá vốn 1 giỏ vào đơn (để hóa đơn in chỉ hiện
          // tên giỏ, còn nhân viên xem lại đơn vẫn thấy thành phần đã chọn).
          const snap = snapshotBundleComponents(it, db);
          base.isBundle = true;
          base.components = snap.components;
          base.costPrice = snap.unitCost;
        }
        return base;
      }),
      discountValue: t.disc, shipping: t.ship, payment, codMethod: payment === "cod" ? posCodMethod : null, paid,
      status: "completed", createdBy: Auth.me().username, createdByRole: Auth.me().role,
    };
    // Trừ kho + cập nhật công nợ / tổng mua (trừ theo lô hết hạn trước).
    // Giỏ combo: giỏ không có tồn riêng — trừ kho từng thành phần đã chọn.
    for (const it of sell) {
      if (it.isBundle) {
        for (const c of it.components || []) {
          const cp = db.products.find((x) => x.id === c.productId);
          if (!cp) continue;
          DB.deductFromLots(cp, (c.qty || 0) * it.qty);
          await DB.put("products", cp);
        }
        continue;
      }
      const p = db.products.find((x) => x.id === it.productId);
      // Hàng chia theo lô: trừ đúng từng lô đã lấy; hàng không lô: trừ FEFO như cũ.
      if (it.lotQtys && Object.keys(it.lotQtys).length) {
        for (const [lotId, q] of Object.entries(it.lotQtys)) DB.deductFromLot(p, lotId, q);
      } else DB.deductFromLots(p, it.qty);
      await DB.put("products", p);
    }
    if (posCustomer) {
      posCustomer.totalBought = (posCustomer.totalBought || 0) + t.total;
      if (payment === "debt") posCustomer.debt = (posCustomer.debt || 0) + t.total;
      else if (paid < t.total) posCustomer.debt = (posCustomer.debt || 0) + (t.total - paid);
      await DB.put("customers", posCustomer);
    }
    await DB.put("orders", order);
    // Tiền mặt / Chuyển khoản / Ghi nợ đều ghi 1 dòng vào Sổ quỹ để Sổ quỹ
    // tự nhận số liệu. Phiếu "Bán hàng" / "Bán hàng ghi nợ" được loại khỏi
    // tổng phiếu thu để khỏi tính 2 lần — xem renderCashbook.
    const cashCode = "PT" + Date.now().toString().slice(-6);
    if (payment === "cash") {
      await DB.put("cashEntries", { id: DB.uid("pt"), code: cashCode, date: todayStr(), time: new Date().toISOString(), type: "in", category: "Bán hàng", method: "cash", amount: t.total, person: order.customerName, note: `Bán hàng ${order.code}`, orderId: order.id });
    }
    if (payment === "transfer") {
      await DB.put("cashEntries", { id: DB.uid("pt"), code: cashCode, date: todayStr(), time: new Date().toISOString(), type: "in", category: "Bán hàng", method: "transfer", amount: t.total, person: order.customerName, note: `Bán hàng ${order.code} (Chuyển khoản)`, orderId: order.id });
    }
    if (payment === "cod") {
      // COD: shipper ứng tiền hàng, tự giữ phí ship — cửa hàng chỉ nhận tiền hàng.
      // Shipper trả bằng tiền mặt thì tiền vào két; trả bằng chuyển khoản thì
      // tiền vào ngân hàng (ghi sai là két thừa / ngân hàng thiếu).
      const cm = posCodMethod === "transfer" ? "transfer" : "cash";
      await DB.put("cashEntries", { id: DB.uid("pt"), code: cashCode, date: todayStr(), time: new Date().toISOString(), type: "in", category: "Bán hàng", method: cm, amount: t.total - t.ship, person: order.customerName, note: `Bán hàng ${order.code} (COD${cm === "transfer" ? " - Chuyển khoản" : ""})`, orderId: order.id });
    }
    // Phí ship thu hộ / chi hộ: đơn có ship và không phải COD thì cửa hàng
    // trả shipper bằng tiền mặt ngay lúc giao. Ô tích "Đã trả shipper"
    // mặc định bật — lưu đơn là tự tạo phiếu chi hộ để khỏi quên (quy tắc
    // Sếp chốt: rút két trả shipper là bắt buộc có phiếu chi).
    if (t.ship > 0 && payment !== "cod" && posShipPaid) {
      await DB.put("cashEntries", { id: DB.uid("pc"), code: "PC" + Date.now().toString().slice(-6), date: todayStr(), time: new Date().toISOString(), type: "out", category: "Chi hộ phí ship", method: "cash", amount: t.ship, person: "Shipper", note: `Chi hộ phí ship ${order.code}`, orderId: order.id });
    }
    if (payment === "debt") {
      await DB.put("cashEntries", { id: DB.uid("pt"), code: cashCode, date: todayStr(), time: new Date().toISOString(), type: "in", category: "Bán hàng ghi nợ", method: "debt", amount: t.total, person: order.customerName, note: `Bán hàng ${order.code} (Ghi nợ)`, orderId: order.id });
    }
    DB.logActivity(`Bán đơn hàng ${order.code} cho ${order.customerName}`, t.total, "shopping-cart");
    // Đơn này chuyển từ Đơn online qua: đánh dấu đơn online "đã xác nhận"
    // (kèm mã đơn POS) — kho đã trừ ở trên nên đơn online coi như đã chốt.
    if (posOnlineOrderId) {
      try {
        const oid = posOnlineOrderId;
        posOnlineOrderId = null;
        const oo = (typeof onlineOrdersCache !== "undefined" ? onlineOrdersCache.find((x) => x.id === oid) : null);
        await firebase.firestore().collection("onlineOrders").doc(oid).update({
          status: "đã xác nhận",
          total: t.total,
          shipFee: t.ship,
          posOrderCode: order.code,
          confirmedAt: firebase.firestore.FieldValue.serverTimestamp(),
          ...(oo ? { items: (oo.items || []).map((it) => ({ ...it, actualQty: onlineActualQty(it) })) } : {}),
        });
        DB.logActivity(`Đơn online ${oo ? oo.code : oid} đã chốt qua POS (${order.code})`, t.total, "globe");
        // Cập nhật cache + số báo trên tab ngay: đơn này không còn "chờ xác nhận"
        // nữa nên số báo phải mất luôn, không chờ vòng quét 30 giây. (Trước đây
        // chỉ Firestore đổi trạng thái, cache + số báo giữ nguyên nên số báo
        // vẫn hiện cho tới khi Sếp mở tab hoặc bấm "Đã giao xong".)
        if (oo) oo.status = "đã xác nhận";
        if (typeof refreshOnlineBadge === "function") refreshOnlineBadge(oo ? onlineOrdersCache : undefined);
      } catch (e) { console.warn("Đánh dấu đơn online đã xác nhận chưa được:", e); }
    }
    // Lưu xong: bỏ hóa đơn vừa lưu khỏi danh sách tab, chuyển sang hóa đơn
    // khác (hoặc tạo hóa đơn mới nếu không còn hóa đơn nào).
    posInvoices = posInvoices.filter((v) => v.id !== posActiveId);
    if (posInvoices.length) posApplyInvoice(posInvoices[0]);
    else posNewInvoice();
    if (printAfter) printOrder(order);
    else notify(`Đã lưu hóa đơn ${order.code} - ${fmt(t.total)}đ`);
    renderPOS();
    setPosMobileView("pick"); // đơn mới: về lại màn hình chọn hàng
  } catch (err) {
    console.error("Lưu hóa đơn thất bại:", err);
    notify(`Lưu hóa đơn chưa xong (${(err && err.message) || "lỗi không rõ"}). Kiểm tra mạng rồi thử lại.`);
  } finally {
    posSaving = false;
    if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = oldSaveText; }
    if (printBtn) { printBtn.disabled = false; printBtn.textContent = oldPrintText; }
  }
}
$("#posSave").addEventListener("click", () => saveOrder(false));
$("#posSavePrint").addEventListener("click", () => saveOrder(true));

// ----- Quét mã vạch bằng camera điện thoại -----
// Thư viện html5-qrcode (tự lưu trong app, js/vendor/) đọc các loại mã vạch
// 1D thường gặp: EAN-13, EAN-8, UPC-A/E, CODE 128/39/93, ITF, CODABAR.
let scanObj = null, scanDone = false;
function stopScan() {
  if (!scanObj) return;
  const s = scanObj; scanObj = null;
  s.stop().then(() => s.clear()).catch(() => { try { s.clear(); } catch (_) {} });
}
// Dừng camera dù cửa sổ đóng bằng cách nào (nút Đóng, bấm nền, phím Esc).
new MutationObserver(() => { if ($("#modal").hidden) stopScan(); }).observe($("#modal"), { attributes: true, attributeFilter: ["hidden"] });
// onCode: hàm xử lý mã quét được (mặc định thêm vào hóa đơn ở tab Bán hàng);
// hint: dòng hướng dẫn trong cửa sổ quét.
function openScanModal(onCode, hint) {
  if (typeof Html5Qrcode === "undefined") {
    notify("Không tải được thư viện quét mã. Kiểm tra mạng rồi thử lại.");
    return;
  }
  scanDone = false;
  const card = openModal(`<h3>Quét mã vạch</h3>
    <p class="muted">${esc(hint || "Đưa mã vạch vào khung hình.")}</p>
    <div id="scanReader" style="width:100%;max-width:340px;margin:0 auto;border-radius:8px;overflow:hidden;background:#000"></div>
    <p class="muted" id="scanStatus">Đang mở camera…</p>
    <div style="margin-top:10px">
      <label class="muted" style="font-size:13px">Hoặc nhập mã bằng tay:</label>
      <div style="display:flex;gap:8px;margin-top:4px">
        <input id="scanManualCode" type="text" autocomplete="off" placeholder="VD: 8997212800295" style="flex:1">
        <button type="button" class="btn btn-primary" id="scanManualAdd">Thêm</button>
      </div>
    </div>
    <div class="modal-actions"><button type="button" class="btn btn-outline" id="scanClose">Đóng</button></div>`);
  $("#scanClose", card).onclick = () => { stopScan(); closeModal(); };
  const addManualCode = () => {
    const code = ($("#scanManualCode", card).value || "").trim();
    if (!code) { notify("Nhập mã vạch trước đã."); return; }
    if (scanDone) return;
    scanDone = true;
    stopScan(); closeModal();
    (onCode || handleScannedCode)(code);
  };
  $("#scanManualAdd", card).onclick = addManualCode;
  $("#scanManualCode", card).addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addManualCode(); } });
  const scanner = new Html5Qrcode("scanReader");
  scanObj = scanner;
  const formats = (typeof Html5QrcodeSupportedFormats !== "undefined") ? [
    Html5QrcodeSupportedFormats.EAN_13, Html5QrcodeSupportedFormats.EAN_8,
    Html5QrcodeSupportedFormats.UPC_A, Html5QrcodeSupportedFormats.UPC_E,
    Html5QrcodeSupportedFormats.CODE_128, Html5QrcodeSupportedFormats.CODE_39,
    Html5QrcodeSupportedFormats.CODE_93, Html5QrcodeSupportedFormats.ITF,
    Html5QrcodeSupportedFormats.CODABAR] : undefined;
  // v79: sửa 2 lỗi Sếp gặp ở v78.
  // (1) Camera trước: videoConstraints ở v78 (chỉ có width/height) đã thay
  // thế luôn ràng buộc facingMode khi thư viện mở camera, nên iPhone mở
  // camera trước. Giờ nhét facingMode vào trong videoConstraints thì dù
  // thư viện gộp kiểu nào, camera sau vẫn được chọn.
  // (2) Khung quét hình vuông (92% cạnh ngắn của khung hình) thay cho khung
  // chữ nhật rộng cũ; khung camera thu nhỏ (tối đa 340px) và bớt chữ để
  // toàn bộ cửa sổ quét vừa màn hình điện thoại, khỏi lướt lên xuống.
  scanner.start({ facingMode: "environment" }, {
    fps: 30,
    qrbox: (w, h) => { const s = Math.floor(Math.min(w, h) * 0.92); return { width: s, height: s }; },
    videoConstraints: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
    experimentalFeatures: { useBarCodeDetectorIfSupported: true },
    formatsToSupport: formats },
    (code) => {
      if (scanDone) return;
      scanDone = true;
      stopScan(); closeModal();
      (onCode || handleScannedCode)(code);
    },
    () => { /* quét chưa ra mã — bỏ qua, vẫn quét tiếp */ }
  ).then(() => {
    const st = $("#scanStatus");
    if (st) st.textContent = "Đang quét…";
  }).catch((err) => {
    const st = $("#scanStatus");
    if (!st) return;
    const msg = String(err || "");
    st.textContent = /permission|denied|NotAllowed/i.test(msg)
      ? "Điện thoại chưa cho phép dùng camera. Sếp mở Cài đặt trình duyệt → cho phép Camera rồi thử lại."
      : "Không mở được camera (" + msg + "). Thử lại hoặc gõ mã bằng tay.";
  });
}
// Mã quét được phải trùng "Mã hàng" của sản phẩm thì mới thêm vào hóa đơn.
function handleScannedCode(code) {
  const p = findProductByCode(DB.get(), code);
  if (!p) {
    $("#posSearch").value = code;
    renderPOS();
    setPosMobileView("pick");
    notify(`Không tìm thấy mặt hàng có mã ${code}. Kiểm tra lại Mã hàng của sản phẩm.`);
    return;
  }
  if (addProductToCart(p) && isMobilePos()) setPosMobileView("bill");
}
$("#posScanBtn").addEventListener("click", () => openScanModal());
