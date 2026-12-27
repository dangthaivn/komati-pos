/* KOMATI — tầng dữ liệu.
 * Chế độ DEMO (chưa có Firebase): dữ liệu lưu ở localStorage của trình duyệt.
 * Khi có firebase-config.js hợp lệ: dùng Firestore + Firebase Auth (xem js/auth.js).
 * Mọi màn hình chỉ gọi DB.* — đổi backend không cần sửa giao diện. */
const DB = (() => {
  const LS_KEY = "komati_demo_db_v1";
  const FIREBASE_READY = typeof window !== "undefined" && window.KOMATI_FIREBASE_CONFIG
    && window.KOMATI_FIREBASE_CONFIG.apiKey && window.KOMATI_FIREBASE_CONFIG.apiKey !== "PASTE_API_KEY_HERE";

  let store = null; // demo store (localStorage)
  let fs = null;    // firestore instance khi có Firebase

  const uid = (p = "id") => p + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const todayStr = (d = new Date()) => { const p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  const fmtMoney = (n) => Math.round(Number(n) || 0).toLocaleString("vi-VN");
  // Tiền đồng không có đơn vị lẻ nên làm tròn về đồng chẵn khi hiển thị
  // (lợi nhuận = doanh thu − giá vốn hay ra số lẻ như 1.092.410,856đ vì
  // số lượng bán lẻ nhân với giá vốn).
  // Số lượng làm tròn tối đa 3 số lẻ (VD 0.345 Kg) để triệt sai số thập
  // phân của JavaScript (1 − 0.655 = 0.34500000000000002) — tồn kho trừ
  // cộng nhiều lần sẽ sinh ra đuôi dài vô nghĩa.
  const roundQty = (q) => { const n = parseFloat((+q || 0).toFixed(3)); return isNaN(n) ? 0 : n; };
  const parseNum = (v) => { const n = parseFloat(String(v).replace(/[^\d.,-]/g, "").replace(",", ".")); return isNaN(n) ? 0 : n; };
  // Giới hạn thời gian chờ một tác vụ mạng: quá hạn thì báo lỗi rõ ràng thay vì
  // treo mãi (đăng nhập từng bị kẹt ở "Đang đăng nhập..." khi mạng chập chờn).
  function withTimeout(promise, ms, message) {
    let t;
    const timeout = new Promise((_, reject) => { t = setTimeout(() => reject(new Error(message || ("Hết thời gian chờ sau " + ms / 1000 + " giây."))), ms); });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
  }

  function seed() {
    const t = todayStr();
    const cats = [
      { id: "cat_trai", name: "Trái cây nhập khẩu" },
      { id: "cat_viet", name: "Trái cây Việt" },
      { id: "cat_gio", name: "Giỏ quà" },
      { id: "cat_combo", name: "Combo - đóng gói" },
      { id: "cat_khac", name: "Vật dụng" },
    ];
    const products = [
      { id: "sp_mau_a", code: "SP000001", name: "Sản phẩm mẫu A", categoryId: "cat_trai", costPrice: 100000, price: 150000, unit: "Kg", units: [{ name: "Thùng", factor: 5, price: 750000 }], stock: 10, expiryDate: null, image: "" },
      { id: "sp_mau_b", code: "SP000002", name: "Sản phẩm mẫu B", categoryId: "cat_viet", costPrice: 60000, price: 90000, unit: "Hộp", units: [], stock: 15, expiryDate: null, image: "" },
      { id: "sp_mau_c", code: "SP000003", name: "Giỏ quà mẫu A", categoryId: "cat_gio", costPrice: 300000, price: 450000, unit: "Giỏ", units: [], stock: 3, expiryDate: null, image: "" },
    ];
    const customers = [
      { id: "kh_mau_a", code: "KH1000001", name: "Khách hàng mẫu A", phone: "", address: "", note: "", debt: 0, totalBought: 0 },
      { id: "kh_mau_b", code: "KH1000002", name: "Khách hàng mẫu B", phone: "", address: "", note: "", debt: 0, totalBought: 0 },
    ];
    return {
      meta: { seededAt: t, version: 1 },
      settings: {
        storeName: "Cửa hàng Farm Plus", storeAddress: "13 Trần Quang Khải, TP Huế",
        storePhone: "0775 657585", logo: "", receiptFooter: "Cảm ơn quý khách đã ủng hộ Farm Plus!",
        receiptFontSize: 12, showLogo: true, showAddress: true, onlineBell: "long",
        receiptTitle: "HÓA ĐƠN BÁN HÀNG", receiptCustName: true, receiptCustAddr: false, receiptCustPhone: false,
      },
      categories: cats,
      products,
      customers,
      suppliers: [],
      employees: [], // auth.js sẽ tạo tài khoản admin mặc định
      orders: [],
      preOrders: [], // đơn khách đặt trước, giao theo ngày hẹn (tab Đơn đặt hàng, v152-dev)
      cashEntries: [],
      stockIns: [],
      stockChecks: [],
      damageReceipts: [],
      activity: [],
    };
  }

  // ---- Lô hàng (dùng cho kiểm kho theo lô & trừ kho FEFO) ----
  // Mỗi sản phẩm có danh sách lô: {id, code, expiryDate, qty}. Tồn kho =
  // tổng số lượng các lô. Sản phẩm cũ chưa có lô thì gom toàn bộ tồn hiện
  // tại thành 1 lô duy nhất.
  function ensureLots(p) {
    if (!p) return p;
    if (!Array.isArray(p.lots)) {
      p.lots = ((p.stock || 0) > 0 || p.expiryDate)
        ? [{ id: uid("lo"), code: "Lô A", expiryDate: p.expiryDate || null, qty: p.stock || 0 }]
        : [];
    } else if (!p.lots.length && p.expiryDate) {
      // Hàng đã có HSD nhưng chưa có lô nào (nhập phiếu bản cũ, nhập từ
      // file): tạo "Lô A" giữ toàn bộ tồn theo HSD đó, để lúc bán hiện ô
      // chọn lô ngay mà không cần nhập lại. Hàng không có HSD thì thôi.
      p.lots = [{ id: uid("lo"), code: "Lô A", expiryDate: p.expiryDate, qty: p.stock || 0 }];
    }
    return p;
  }
  function recalcStock(p) {
    // Tồn kho = tổng các lô; hạn sử dụng của sản phẩm = HSD sớm nhất còn hàng.
    if (Array.isArray(p.lots) && p.lots.length) {
      p.stock = roundQty(p.lots.reduce((s, l) => s + (parseFloat(l.qty) || 0), 0));
      const exps = p.lots.filter((l) => (parseFloat(l.qty) || 0) > 0 && l.expiryDate).map((l) => l.expiryDate).sort();
      p.expiryDate = exps.length ? exps[0] : null;
    }
    return p;
  }
  // Trừ kho theo lô hết hạn trước (FEFO): bán lô sắp hết hạn trước.
  function deductFromLots(p, qty) {
    if (!Array.isArray(p.lots) || !p.lots.length) { p.stock = roundQty((p.stock || 0) - qty); return; }
    let left = qty;
    const sorted = p.lots.slice().sort((a, b) => String(a.expiryDate || "9999").localeCompare(String(b.expiryDate || "9999")));
    for (const lot of sorted) {
      if (left <= 0) break;
      const take = Math.min(parseFloat(lot.qty) || 0, left);
      lot.qty = roundQty((parseFloat(lot.qty) || 0) - take);
      left -= take;
    }
    recalcStock(p);
  }
  // Lô mặc định để bán: lô còn hàng, hết hạn sớm nhất (đúng kiểu trừ kho
  // FEFO hiện tại). Trả về null khi hàng không quản lý theo lô.
  function fefoLot(p) {
    if (!p || !Array.isArray(p.lots)) return null;
    const avail = p.lots.filter((l) => (parseFloat(l.qty) || 0) > 0);
    if (!avail.length) return null;
    avail.sort((a, b) => String(a.expiryDate || "9999").localeCompare(String(b.expiryDate || "9999")));
    return avail[0];
  }
  // Trừ kho đúng 1 lô đã chọn lúc bán: chỉ trừ lô đó, KHÔNG trừ sang lô
  // khác. Trả về số lượng thực tế đã trừ (0 nếu lô không tồn tại/đã hết).
  function deductFromLot(p, lotId, qty) {
    if (!p) return 0;
    if (!Array.isArray(p.lots) || !p.lots.length) { p.stock = roundQty((p.stock || 0) - qty); return qty; }
    const lot = p.lots.find((l) => l.id === lotId);
    if (!lot) return 0;
    const take = Math.min(parseFloat(lot.qty) || 0, qty);
    lot.qty = roundQty((parseFloat(lot.qty) || 0) - take);
    recalcStock(p);
    return take;
  }
  // Hoàn kho về đúng lô đã bán (hủy/trả hàng). Không rõ lô (đơn cũ) thì
  // hoàn về lô hết hạn sớm nhất để tổng tồn các lô luôn khớp với tồn kho.
  function restoreToLot(p, lotId, qty) {
    if (!p) return;
    if (!Array.isArray(p.lots) || !p.lots.length) { p.stock = roundQty((p.stock || 0) + qty); return; }
    const lot = p.lots.find((l) => l.id === lotId) || fefoLot(p) || p.lots[0];
    lot.qty = roundQty((parseFloat(lot.qty) || 0) + qty);
    recalcStock(p);
  }

  function loadDemo() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) { store = JSON.parse(raw); return; }
    } catch (e) { /* bỏ qua, tạo mới */ }
    store = seed();
    saveDemo();
  }
  function saveDemo() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(store)); } catch (e) { /* hết dung lượng */ }
  }

  // ---- Firestore (khi đã cấu hình) ----
  const HISTORY_DAYS = 60;
  const DATE_FILTERED_COLS = new Set(["orders", "cashEntries", "stockIns", "stockChecks", "damageReceipts"]);
  let fullHistoryLoaded = false;
  function cutoffDateStr(days = HISTORY_DAYS) {
    const d = new Date();
    d.setDate(d.getDate() - days);
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  let historyCutoff = cutoffDateStr(HISTORY_DAYS);

  async function initFirebase() {
    if (!FIREBASE_READY || typeof firebase === "undefined") return false;
    try {
      if (!firebase.apps.length) firebase.initializeApp(window.KOMATI_FIREBASE_CONFIG);
      fs = firebase.firestore();
      // Bật bộ nhớ đệm ngoại tuyến (IndexedDB) để giảm lượt đọc lặp lại khi F5 / mở lại PWA.
      // Bọc try/catch vì tab ẩn danh hoặc trình duyệt cũ có thể không hỗ trợ.
      try {
        fs.enablePersistence({ synchronizeTabs: true }).catch(() => {});
      } catch (e) { /* bỏ qua nếu trình duyệt không hỗ trợ persistence */ }
      return true;
    } catch (e) { console.warn("Firebase init lỗi:", e); return false; }
  }
  // Bỏ "preOrders" khỏi lần đọc ban đầu vì đã có listener onSnapshot riêng ở js/app.js.
  const COLS = ["settings", "categories", "products", "customers", "suppliers", "employees", "orders", "cashEntries", "stockIns", "stockChecks", "damageReceipts", "activity"];
  function fetchCollectionSnap(coll, loadFull) {
    if (coll === "activity") {
      return fs.collection("activity").orderBy("time", "desc").limit(100).get();
    }
    if (!loadFull && DATE_FILTERED_COLS.has(coll)) {
      return fs.collection(coll).where("date", ">=", historyCutoff).get();
    }
    return fs.collection(coll).get();
  }
  function normalizeCategories(list) {
    const catOrderOf = (c) => (typeof c.catOrder === "number" ? c.catOrder : 1e9);
    list.sort((a, b) => catOrderOf(a) - catOrderOf(b) || String(a.name || "").localeCompare(String(b.name || "")));
  }
  async function loadFromFirestore(loadFull = false) {
    historyCutoff = cutoffDateStr(HISTORY_DAYS);
    const useFull = !!loadFull || fullHistoryLoaded;
    const data = { meta: { version: 1 }, preOrders: (store && Array.isArray(store.preOrders)) ? store.preOrders : [] };
    const colList = COLS.filter((c) => c !== "settings");
    // Đọc song song các collection (nhóm lịch sử mặc định chỉ lấy 60 ngày gần nhất, activity giới hạn 100).
    const [settingsDoc, seedMarker, ...snaps] = await withTimeout(Promise.all([
      fs.collection("settings").doc("store").get(),
      fs.collection("settings").doc("seed").get(),
      ...colList.map((c) => fetchCollectionSnap(c, useFull)),
    ]), 15000, "Tải dữ liệu cửa hàng quá lâu. Kiểm tra mạng rồi thử lại.");
    colList.forEach((c, i) => {
      data[c] = snaps[i].docs.map((d) => ({ id: d.id, ...d.data() }));
    });
    if (useFull) fullHistoryLoaded = true;
    data.settings = settingsDoc.exists ? settingsDoc.data() : seed().settings;
    if (!seedMarker.exists) {
      // Bảo vệ dữ liệu thật: nếu Firestore đã có dữ liệu thì tuyệt đối không ghi dữ liệu mẫu.
      const hasRealData = data.products.length > 0 || data.customers.length > 0 || data.orders.length > 0 || data.categories.length > 0;
      if (hasRealData) {
        fs.collection("settings").doc("seed").set({ done: true, at: new Date().toISOString() }).catch(() => {});
      } else {
        try {
          const s = seed();
          s.products.forEach(ensureLots);
          const jobs = [];
          if (!settingsDoc.exists) jobs.push(saveToFirestore("settings", s.settings));
          const missing = (coll, items) => items.filter((it) => !data[coll].some((x) => x.id === it.id));
          for (const c of missing("categories", s.categories)) { data.categories.push(c); jobs.push(saveToFirestore("categories", c)); }
          for (const p of missing("products", s.products)) { data.products.push(p); jobs.push(saveToFirestore("products", p)); }
          for (const cu of missing("customers", s.customers)) { data.customers.push(cu); jobs.push(saveToFirestore("customers", cu)); }
          jobs.push(fs.collection("settings").doc("seed").set({ done: true, at: new Date().toISOString() }));
          await Promise.all(jobs);
        } catch (e) { console.warn("Bỏ qua khởi tạo dữ liệu mẫu (không đủ quyền ghi settings hoặc lỗi mạng):", e); }
      }
    }
    data.products.forEach(ensureLots);
    await backfillActivity(data);
    // Xếp nhật ký mới nhất trước để "Hoạt động gần đây" luôn hiện đúng thứ tự.
    if (Array.isArray(data.activity)) data.activity.sort((a, b) => String(b.time || "").localeCompare(String(a.time || "")));
    normalizeCategories(data.categories);
    if (data.categories.some((c) => typeof c.catOrder !== "number")) {
      data.categories.forEach((c, i) => { c.catOrder = i; });
      await Promise.all(data.categories.map((c) => saveToFirestore("categories", c)));
    }
    return data;
  }
  // Dữ liệu công khai cho trang shop (publicProducts): CHỈ giữ trường hiển thị
  // cho khách, tuyệt đối không chứa giá vốn (costPrice), lô (lots), HSD (expiryDate).
  function toPublicProduct(p) {
    if (!p || !p.id) return null;
    const pub = {
      id: p.id,
      code: p.code || "",
      name: p.name || "",
      categoryId: p.categoryId || "",
      price: Number(p.price) || 0,
      unit: p.unit || "",
      image: p.image || "",
      stock: roundQty(p.stock),
      isBundle: !!p.isBundle,
    };
    if (typeof p.shopOrder === "number") pub.shopOrder = p.shopOrder;
    return pub;
  }
  // Chuẩn hóa email đăng nhập Firebase Auth từ username (khớp js/auth.js).
  function employeeEmail(username) {
    const u = String(username || "").trim().toLowerCase();
    if (!u) return "";
    return u.includes("@") ? u : u + "@komati.local";
  }
  async function saveToFirestore(coll, item) {
    if (coll === "settings") { await fs.collection("settings").doc("store").set(item); return; }
    await fs.collection(coll).doc(item.id).set(item);
    // Tự động đồng bộ bản công khai sang publicProducts khi lưu/sửa/đổi tồn kho sản phẩm.
    if (coll === "products") {
      const pub = toPublicProduct(item);
      if (pub) fs.collection("publicProducts").doc(item.id).set(pub).catch((e) => console.warn("Đồng bộ publicProducts lỗi:", e));
    }
    // Tự động đồng bộ bảng ánh xạ staffEmails/<email> khi Quản trị thêm/sửa nhân viên.
    if (coll === "employees") {
      const em = employeeEmail(item.username);
      if (em) {
        fs.collection("staffEmails").doc(em).set({
          role: item.role || "Bán hàng",
          employeeId: item.id,
          username: item.username || "",
          updatedAt: new Date().toISOString(),
        }).catch((e) => console.warn("Đồng bộ staffEmails lỗi:", e));
      }
    }
  }
  async function deleteFromFirestore(coll, id, prevItem) {
    await fs.collection(coll).doc(id).delete();
    if (coll === "products") {
      fs.collection("publicProducts").doc(id).delete().catch((e) => console.warn("Xóa publicProducts lỗi:", e));
    }
    // Khi xóa nhân viên, xóa luôn bản ghi staffEmails để thu hồi quyền Firestore ngay lập tức.
    if (coll === "employees" && prevItem) {
      const em = employeeEmail(prevItem.username);
      if (em && em !== "admin@komati.local") {
        fs.collection("staffEmails").doc(em).delete().catch((e) => console.warn("Xóa staffEmails lỗi:", e));
      }
    }
  }
  // Đồng bộ toàn bộ employees hiện có -> staffEmails (đảm bảo nhân viên cũ có doc ID emp_... không bị khóa nhầm).
  async function syncAllStaffEmails() {
    if (!fs) return { synced: 0, removed: 0 };
    const list = (store && Array.isArray(store.employees)) ? store.employees : [];
    const validEmails = new Set(["admin@komati.local"]);
    const jobs = [];
    for (const emp of list) {
      const em = employeeEmail(emp.username);
      if (!em) continue;
      validEmails.add(em);
      jobs.push(fs.collection("staffEmails").doc(em).set({
        role: emp.role || "Bán hàng",
        employeeId: emp.id,
        username: emp.username || "",
        updatedAt: new Date().toISOString(),
      }));
    }
    await Promise.all(jobs);
    let removed = 0;
    try {
      const snap = await fs.collection("staffEmails").get();
      const stale = snap.docs.filter((d) => !validEmails.has(d.id));
      await Promise.all(stale.map((d) => d.ref.delete()));
      removed = stale.length;
    } catch (e) { console.warn("Dọn staffEmails cũ chưa được:", e); }
    return { synced: jobs.length, removed };
  }
  // Đồng bộ toàn bộ products -> publicProducts (dùng khi mới bật rules hoặc rà soát lại dữ liệu web).
  async function syncAllPublicProducts(onProgress) {
    if (!fs) return { synced: 0, removed: 0 };
    const list = (store && Array.isArray(store.products)) ? store.products : [];
    const total = list.length;
    const validIds = new Set(list.map((p) => p.id));
    let done = 0;
    const BATCH = 20;
    for (let i = 0; i < total; i += BATCH) {
      const slice = list.slice(i, i + BATCH);
      await Promise.all(slice.map((p) => {
        const pub = toPublicProduct(p);
        return pub ? fs.collection("publicProducts").doc(p.id).set(pub) : Promise.resolve();
      }));
      done = Math.min(total, i + slice.length);
      if (typeof onProgress === "function") onProgress(done, total);
    }
    // Dọn các bản ghi thừa trên publicProducts không còn trong products.
    let removed = 0;
    try {
      const snap = await fs.collection("publicProducts").get();
      const stale = snap.docs.filter((d) => !validIds.has(d.id));
      for (let i = 0; i < stale.length; i += BATCH) {
        await Promise.all(stale.slice(i, i + BATCH).map((d) => d.ref.delete()));
      }
      removed = stale.length;
    } catch (e) { console.warn("Dọn publicProducts cũ chưa được:", e); }
    return { synced: total, removed };
  }
  // Cấu trúc rỗng dùng trước khi đăng nhập: Firestore cấm mọi truy cập khi
  // chưa xác thực, nên không thể đọc dữ liệu thật ở bước khởi động.
  function emptyShell() {
    return {
      meta: { version: 1 },
      settings: seed().settings,
      categories: [], products: [], customers: [], suppliers: [], employees: [],
      orders: [], preOrders: [], cashEntries: [], stockIns: [], stockChecks: [], damageReceipts: [], activity: [],
    };
  }
  // Đợi Firebase Auth xác định xong trạng thái đăng nhập (tài khoản đã lưu
  // trên máy sẽ tự khôi phục; chưa đăng nhập thì trả về null sau tối đa 3 giây).
  function currentAuthUser() {
    return new Promise((resolve) => {
      try {
        if (typeof firebase === "undefined" || !firebase.auth) return resolve(null);
        const auth = firebase.auth();
        if (auth.currentUser) return resolve(auth.currentUser);
        let done = false;
        const finish = (u) => { if (!done) { done = true; clearTimeout(t); try { unsub(); } catch (e) {} resolve(u || null); } };
        const t = setTimeout(() => finish(auth.currentUser), 3000);
        const unsub = auth.onAuthStateChanged((u) => finish(u));
      } catch (e) { resolve(null); }
    });
  }

  // ---- API chung (giao diện chỉ gọi các hàm này) ----
  async function init() {
    const ok = await initFirebase();
    if (ok) {
      const user = await currentAuthUser();
      if (user) {
        try { store = await loadFromFirestore(); }
        catch (e) { console.warn("Không tải được dữ liệu Firestore:", e); store = emptyShell(); }
      } else {
        // Chưa đăng nhập: không đọc Firestore (luật cấm), dùng dữ liệu trống
        // tại chỗ để màn hình đăng nhập hoạt động; dữ liệu thật tải sau khi
        // đăng nhập xong (xem loadAfterLogin).
        store = emptyShell();
      }
    } else loadDemo();
    if (store && Array.isArray(store.products)) store.products.forEach(ensureLots);
    return { firebase: ok };
  }
  // Sau khi đăng nhập thành công mới được phép đọc/ghi Firestore: tải dữ liệu
  // thật về (và ghi dữ liệu mẫu nếu kho còn trống).
  async function loadAfterLogin() {
    if (!fs) return store;
    store = await loadFromFirestore();
    return store;
  }
  // Tải lại toàn bộ dữ liệu từ Firestore (giữ tương thích cũ nếu cần).
  async function reload() {
    if (!fs) return false;
    store = await loadFromFirestore(fullHistoryLoaded);
    return true;
  }
  // Tải chọn lọc đúng các collection được chỉ định để tiết kiệm lượt đọc Firestore
  // thay vì tải sạch toàn bộ 10 collection.
  async function reloadCollections(collections) {
    if (!fs) return false;
    const list = [...new Set((collections || []).filter(Boolean))];
    if (!list.length) return false;
    if (!store) store = emptyShell();
    historyCutoff = cutoffDateStr(HISTORY_DAYS);
    const snaps = await withTimeout(Promise.all(list.map((c) => {
      if (c === "settings") return fs.collection("settings").doc("store").get();
      return fetchCollectionSnap(c, fullHistoryLoaded);
    })), 15000, "Tải dữ liệu quá lâu. Kiểm tra mạng rồi thử lại.");
    list.forEach((c, i) => {
      if (c === "settings") {
        if (snaps[i].exists) store.settings = snaps[i].data();
        return;
      }
      const rows = snaps[i].docs.map((d) => ({ id: d.id, ...d.data() }));
      if (c === "products") rows.forEach(ensureLots);
      else if (c === "categories") normalizeCategories(rows);
      else if (c === "activity") rows.sort((a, b) => String(b.time || "").localeCompare(String(a.time || "")));
      store[c] = rows;
    });
    return true;
  }
  // Đọc trực tiếp duy nhất 1 document từ Firestore và cập nhật lại vào store cục bộ
  // (ví dụ lấy số nợ mới nhất của 1 khách trước khi thu nợ: chỉ tốn 1 read).
  async function getDoc(coll, id) {
    if (!fs || !coll || !id) {
      const arr = store && store[coll];
      return Array.isArray(arr) ? (arr.find((x) => x.id === id) || null) : null;
    }
    const snap = await withTimeout(fs.collection(coll).doc(id).get(), 15000, "Tải dữ liệu quá lâu. Kiểm tra mạng rồi thử lại.");
    if (!snap.exists) return null;
    const item = { id: snap.id, ...snap.data() };
    if (coll === "products") ensureLots(item);
    if (store && Array.isArray(store[coll])) {
      const idx = store[coll].findIndex((x) => x.id === id);
      if (idx >= 0) store[coll][idx] = item; else store[coll].push(item);
    }
    return item;
  }
  // Tải toàn bộ lịch sử cũ hơn 60 ngày cho các collection phát sinh theo ngày
  // (orders, cashEntries, stockIns, stockChecks) khi người dùng cần đối soát/xem báo cáo cũ.
  async function loadFullHistory() {
    if (!fs) { fullHistoryLoaded = true; return false; }
    if (fullHistoryLoaded) return true;
    const targets = ["orders", "cashEntries", "stockIns", "stockChecks", "damageReceipts"];
    const snaps = await withTimeout(Promise.all(targets.map((c) => fs.collection(c).get())), 20000, "Tải lịch sử cũ quá lâu. Kiểm tra mạng rồi thử lại.");
    if (!store) store = emptyShell();
    targets.forEach((c, i) => {
      store[c] = snaps[i].docs.map((d) => ({ id: d.id, ...d.data() }));
    });
    fullHistoryLoaded = true;
    return true;
  }
  function get() { return store; }
  function save() { if (fs) { /* Firestore: ghi theo từng collection khi thay đổi (xem put/remove) */ } else saveDemo(); }
  async function put(coll, item) {
    // Ghi Firestore TRƯỚC rồi mới cập nhật store cục bộ: trước đây store
    // cập nhật trước nên lưu hỏng thì món vẫn hiện tới khi tải lại trang,
    // và bấm Lưu lại thì mã tự sinh đổi khác nên sinh trùng. Hết thời gian
    // chờ 15 giây thì báo lỗi để nút Lưu được mở lại (như lúc tải dữ liệu).
    if (fs) await withTimeout(saveToFirestore(coll, item), 15000, "Lưu lên máy chủ quá lâu (15 giây). Kiểm tra mạng rồi thử lại.");
    const arr = store[coll];
    if (Array.isArray(arr)) {
      const i = arr.findIndex((x) => x.id === item.id);
      if (i >= 0) arr[i] = item; else arr.push(item);
    } else if (coll === "settings") store.settings = item;
    if (!fs) saveDemo();
  }
  async function remove(coll, id) {
    const arr = store[coll];
    const prevItem = Array.isArray(arr) ? arr.find((x) => x.id === id) : null;
    // Đợi xóa trên Firestore thành công rồi mới xóa khỏi store cục bộ để tránh lệch UI nếu mất mạng.
    if (fs) await withTimeout(deleteFromFirestore(coll, id, prevItem), 15000, "Xóa trên máy chủ quá lâu (15 giây). Kiểm tra mạng rồi thử lại.");
    if (Array.isArray(arr)) { const i = arr.findIndex((x) => x.id === id); if (i >= 0) arr.splice(i, 1); }
    if (!fs) saveDemo();
  }
  // Nhật ký cửa hàng (Hoạt động gần đây ở Tổng quan): mỗi mục ghi vào
  // Firestore để tải lại trang / đổi máy vẫn còn. Trước đây hàm này chỉ
  // ghi vào bộ nhớ trong phiên nên nhật ký luôn trống sau khi tải lại —
  // đó là lý do Sếp thấy "Chưa có hoạt động nào."
  function logActivity(text, amount, icon = "receipt", time = new Date()) {
    const entry = { id: uid("ac"), text, amount, icon, time: time.toISOString() };
    store.activity.unshift(entry);
    const dropped = store.activity.splice(60);
    if (fs) {
      saveToFirestore("activity", entry).catch((e) => console.warn("Không ghi được nhật ký:", e));
      dropped.forEach((d) => deleteFromFirestore("activity", d.id).catch(() => {}));
    } else saveDemo();
  }
  // Lần đầu sau khi sửa: nhật ký trên Firestore còn trống (trước đây không
  // ghi) nhưng cửa hàng đã có dữ liệu thật — dựng lại nhật ký từ đơn hàng,
  // phiếu thu/chi, nhập kho, kiểm kho. Chỉ chạy khi nhật ký đang trống.
  async function backfillActivity(data) {
    if (!fs || (data.activity && data.activity.length)) return;
    const entries = [];
    const push = (text, amount, icon, time) => {
      const t = time ? new Date(time) : null;
      if (!t || isNaN(t.getTime())) return;
      entries.push({ id: uid("ac"), text, amount, icon, time: t.toISOString() });
    };
    const byId = (coll, id) => (data[coll] || []).find((x) => x.id === id);
    const at = (x) => x.time || (x.date ? x.date + "T00:00:00" : null);
    const orderRevenue = (o) => (o.items || []).reduce((s, it) => s + (it.price || 0) * (it.qty || 0) - (it.discount || 0), 0) - (o.discountValue || 0) + (o.shipping || 0);
    for (const o of data.orders || []) {
      const rev = orderRevenue(o);
      if (o.status === "returned") push(`Trả hàng hóa đơn ${o.code}`, rev, "rotate-ccw", at(o));
      else if (o.status === "cancelled") push(`Hủy hóa đơn ${o.code}`, rev, "trash-2", at(o));
      else push(`Bán đơn hàng ${o.code} cho ${o.customerName || "Khách lẻ"}`, rev, "shopping-cart", at(o));
    }
    // Phiếu tự sinh theo đơn hàng / nhập kho / trả hàng đã có dòng nhật ký
    // riêng từ dữ liệu gốc nên bỏ qua ở đây để khỏi ghi trùng.
    const AUTO_CATS = ["Bán hàng", "Bán hàng ghi nợ", "Hoàn tiền trả hàng", "Mua hàng"];
    for (const x of data.cashEntries || []) {
      if (AUTO_CATS.includes(x.category)) continue;
      if (x.category === "Khách trả nợ") {
        const c = x.customerId ? byId("customers", x.customerId) : null;
        push(`${c ? c.name : (x.person || "Khách hàng")} trả nợ`, x.amount, "banknote", at(x));
      } else if (x.category === "Thu tiền khách trả") {
        push(`${x.person || "Khách hàng"} trả nợ`, x.amount, "banknote", at(x));
      } else if (x.type === "in") push(`Phiếu thu ${x.category}${x.note ? " — " + x.note : ""}`, x.amount, "banknote", at(x));
      else push(`Phiếu chi ${x.category}${x.note ? " — " + x.note : ""}`, x.amount, "arrow-up-right", at(x));
    }
    for (const s of data.stockIns || []) {
      if (Array.isArray(s.items)) {
        if (s.status === "completed") push(`Nhập hàng ${s.code || ""} (${s.items.length} món)`, s.totalValue || 0, "package-plus", at(s));
        continue;
      }
      const p = s.productId ? byId("products", s.productId) : null;
      const unit = p && p.unit ? " " + p.unit : "";
      push(`Nhập kho ${s.qty}${unit} ${s.name}`, (s.qty || 0) * (s.cost || 0), "package-plus", at(s));
    }
    for (const r of data.stockChecks || []) {
      const changed = (r.items || []).filter((it) => (it.diff || 0) !== 0).length;
      push(`Kiểm kho ${r.code}: ${(r.items || []).length} dòng kiểm, ${changed} dòng đổi số lượng`, r.totalDiff || 0, "clipboard-check", at(r));
    }
    // Bỏ trùng (cùng nội dung + cùng thời điểm), xếp mới nhất trước, giữ tối đa 60.
    const seen = new Set();
    const list = entries
      .filter((e) => { const k = e.text + "|" + e.time; if (seen.has(k)) return false; seen.add(k); return true; })
      .sort((a, b) => String(b.time).localeCompare(String(a.time)))
      .slice(0, 60);
    if (!list.length) return;
    data.activity = list;
    await Promise.all(list.map((e) => saveToFirestore("activity", e).catch(() => {})));
  }

  return { init, get, save, put, remove, logActivity, uid, todayStr, fmtMoney, roundQty, parseNum, isFirebase: () => !!fs, loadAfterLogin, reload, reloadCollections, getDoc, loadFullHistory, isFullHistoryLoaded: () => fullHistoryLoaded, historyCutoffDate: () => historyCutoff, ensureLots, recalcStock, deductFromLots, fefoLot, deductFromLot, restoreToLot, withTimeout, syncAllPublicProducts, syncAllStaffEmails };
})();
