/* KOMATI — đăng nhập & phân quyền.
 * BẢO MẬT: mật khẩu KHÔNG BAO GIỜ lưu dạng text trong code hay localStorage.
 * - Chế độ Firebase: dùng Firebase Auth (mật khẩu lưu & băm phía Google).
 * - Chế độ demo (chưa nối Firebase): mật khẩu lưu dưới dạng SHA-256 + salt
 *   trong bản ghi nhân viên; tài khoản admin mặc định được tạo ở lần chạy đầu.
 * Nút "Ghi nhớ đăng nhập": luôn lưu TÊN ĐĂNG NHẬP để điền sẵn lần sau; khi
 * tích vào thì phiên đăng nhập còn được giữ lại sau khi đóng tab/trình duyệt
 * (không tích thì đóng tab là phải đăng nhập lại như trước). */
const Auth = (() => {
  const SESSION_KEY = "komati_session";
  const REMEMBER_KEY = "komati_remember_user";

  const PERMISSIONS = [
    { key: "dashboard", label: "Xem Tổng quan" },
    { key: "pos", label: "Bán hàng (POS)" },
    { key: "products", label: "Quản lý Hàng hóa" },
    { key: "orders", label: "Quản lý Đơn hàng" },
    { key: "customers", label: "Quản lý Khách hàng" },
    { key: "employees", label: "Quản lý Nhân viên" },
    { key: "cashbook", label: "Quản lý Sổ quỹ" },
    { key: "print", label: "Cài đặt In ấn" },
  ];
  const ROLE_PRESETS = {
    "Quản trị": PERMISSIONS.map((p) => p.key),
    "Thu ngân": ["dashboard", "pos", "orders", "customers", "cashbook"],
    "Bán hàng": ["dashboard", "pos", "products", "orders", "customers"],
    "Kho": ["dashboard", "products", "orders"],
  };

  let currentUser = null;

  async function sha256(str) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  function makeSalt() { return Math.random().toString(36).slice(2, 10); }
  async function hashPassword(password, salt) { return sha256(salt + "::" + password); }

  async function ensureAdmin() {
    // Chế độ Firebase: tài khoản admin được tạo trong Firebase Auth (xem firebase-config.js),
    // không tạo tài khoản demo ở đây.
    if (DB.isFirebase()) return;
    const db = DB.get();
    if (!db.employees.find((e) => e.username === "admin")) {
      const salt = makeSalt();
      db.employees.push({
        id: "emp_admin", username: "admin", name: "Quản trị viên",
        role: "Quản trị", permissions: ROLE_PRESETS["Quản trị"].slice(),
        salt, passwordHash: await hashPassword("123456", salt),
        phone: "", note: "Tài khoản quản lý mặc định — đổi mật khẩu ngay sau lần đăng nhập đầu.",
      });
      DB.save();
    }
  }

  async function loginDemo(username, password) {
    const db = DB.get();
    const base = username.split("@")[0];
    const emp = db.employees.find((e) => e.username === username)
      || db.employees.find((e) => e.username === base);
    if (!emp) return { ok: false, error: "Tên đăng nhập hoặc mật khẩu chưa đúng." };
    const hash = await hashPassword(password, emp.salt);
    if (hash !== emp.passwordHash) return { ok: false, error: "Tên đăng nhập hoặc mật khẩu chưa đúng." };
    return { ok: true, user: emp };
  }

  async function loginFirebase(username, password, remember) {
    // Firebase Auth cần email. Sếp có thể gõ "admin" hoặc cả email "admin@komati.local":
    // nếu đã có @ thì dùng nguyên, chưa có thì tự thêm @komati.local.
    const email = username.includes("@") ? username.toLowerCase() : username.toLowerCase() + "@komati.local";
    // "Ghi nhớ đăng nhập": giữ phiên Firebase ở máy (LOCAL) để lần sau mở app
    // vẫn còn đăng nhập; không tích thì phiên chỉ sống trong tab (SESSION).
    // Phải đặt trước khi đăng nhập mới có hiệu lực.
    if (typeof firebase !== "undefined" && firebase.auth) {
      try {
        await firebase.auth().setPersistence(remember
          ? firebase.auth.Auth.Persistence.LOCAL
          : firebase.auth.Auth.Persistence.SESSION);
      } catch (e) { /* giữ kiểu lưu mặc định nếu đặt không được */ }
    }
    // Đăng nhập và tải dữ liệu đều có giới hạn 20 giây: mạng chập chờn làm
    // yêu cầu treo mãi thì app báo rõ để thử lại, thay vì kẹt ở "Đang đăng nhập...".
    let cred;
    try {
      cred = await DB.withTimeout(firebase.auth().signInWithEmailAndPassword(email, password), 20000, "__KOMATI_TIMEOUT__");
    } catch (e) {
      // Chỉ bắt lỗi hết thời gian chờ; các lỗi Firebase Auth (sai mật khẩu, khóa tài khoản...)
      // ném ra để login() dịch đúng mã lỗi bằng firebaseErr().
      if (e && e.message === "__KOMATI_TIMEOUT__") {
        return { ok: false, error: "Đăng nhập quá lâu (mạng chậm hoặc mất kết nối). Kiểm tra mạng rồi thử lại." };
      }
      throw e;
    }
    // Đăng nhập xong mới được đọc Firestore: tải dữ liệu thật về trước khi
    // tìm hồ sơ nhân viên (trước đây app đọc Firestore ngay lúc khởi động,
    // khi chưa đăng nhập nên bị luật cấm và dữ liệu trống, gây lỗi đăng nhập).
    try {
      await DB.withTimeout(DB.loadAfterLogin(), 20000);
    } catch (e) {
      return { ok: false, error: "Đã đăng nhập nhưng tải dữ liệu quá lâu. Kiểm tra mạng rồi thử lại." };
    }
    const db = DB.get();
    const base = username.split("@")[0];
    let emp = db.employees.find((e) => e.id === cred.user.uid)
      || db.employees.find((e) => e.username === username)
      || db.employees.find((e) => e.username === base);
    if (!emp) {
      // Bỏ logic tự gán quyền Quản trị theo tiền tố "admin": chỉ khởi tạo tài khoản
      // Quản trị gốc đúng 1 lần khi chưa có Quản trị nào và đúng email admin@komati.local.
      const hasAnyAdmin = db.employees.some((e) => e.role === "Quản trị");
      const isBootstrapAdmin = !hasAnyAdmin && String(cred.user.email || "").toLowerCase() === "admin@komati.local";
      emp = {
        id: cred.user.uid,
        username: base,
        name: isBootstrapAdmin ? "Quản trị viên" : base,
        role: isBootstrapAdmin ? "Quản trị" : "Bán hàng",
        permissions: (isBootstrapAdmin ? ROLE_PRESETS["Quản trị"] : ROLE_PRESETS["Bán hàng"]).slice(),
        phone: "",
        note: "",
      };
      try { await DB.put("employees", emp); } catch (_) { /* nhân viên thường không có quyền ghi employees */ }
    }
    return { ok: true, user: emp };
  }

  async function login(username, password, remember) {
    username = (username || "").trim();
    if (!username || !password) return { ok: false, error: "Vui lòng nhập tên đăng nhập và mật khẩu." };
    // App đã nối Firebase nhưng thư viện Firebase chưa tải xong (mất mạng
    // thoáng qua): báo rõ để biết tải lại trang, thay vì lỗi chung chung.
    if (window.KOMATI_FIREBASE_CONFIG && window.KOMATI_FIREBASE_CONFIG.apiKey
      && window.KOMATI_FIREBASE_CONFIG.apiKey !== "PASTE_API_KEY_HERE"
      && typeof firebase === "undefined") {
      return { ok: false, error: "Không tải được dịch vụ đăng nhập. Kiểm tra mạng rồi tải lại trang." };
    }
    try {
      const res = DB.isFirebase() ? await loginFirebase(username, password, remember) : await loginDemo(username, password);
      if (!res.ok) return res;
      currentUser = res.user;
      // Phiên đăng nhập: tích "Ghi nhớ đăng nhập" thì lưu bền (localStorage)
      // để đóng tab/trình duyệt rồi mở lại vẫn còn đăng nhập; không tích thì
      // chỉ lưu trong tab (sessionStorage) như trước. Xóa bản ghi ở kho còn
      // lại để phiên cũ không tự khôi phục sai.
      const store = remember ? localStorage : sessionStorage;
      const other = remember ? sessionStorage : localStorage;
      try { other.removeItem(SESSION_KEY); } catch (e) { /* bỏ qua */ }
      try { store.setItem(SESSION_KEY, JSON.stringify({ username: currentUser.username, ts: Date.now() })); } catch (e) { /* bỏ qua */ }
      return { ok: true, user: currentUser };
    } catch (e) {
      const code = e && e.code ? String(e.code) : "";
      const msg = {
        "auth/invalid-email": "Tên đăng nhập chưa đúng định dạng.",
        "auth/user-not-found": "Tên đăng nhập hoặc mật khẩu chưa đúng.",
        "auth/wrong-password": "Tên đăng nhập hoặc mật khẩu chưa đúng.",
        "auth/invalid-credential": "Tên đăng nhập hoặc mật khẩu chưa đúng.",
        "auth/user-disabled": "Tài khoản này đã bị khóa.",
        "auth/too-many-requests": "Đăng nhập sai quá nhiều lần. Thử lại sau ít phút.",
        "auth/network-request-failed": "Không có mạng. Kiểm tra kết nối rồi thử lại.",
      }[code];
      return { ok: false, error: msg || ("Không đăng nhập được" + (code ? " (" + code + ")" : "") + ". Kiểm tra lại thông tin hoặc mạng.") };
    }
  }
  function logout() {
    currentUser = null;
    // Đăng xuất là hết phiên ở cả 2 kho (kể cả phiên đã "Ghi nhớ" trước đó).
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) { /* bỏ qua */ }
    try { localStorage.removeItem(SESSION_KEY); } catch (e) { /* bỏ qua */ }
    if (DB.isFirebase() && typeof firebase !== "undefined") firebase.auth().signOut().catch(() => {});
  }
  function restoreSession() {
    try {
      // Phiên đã "Ghi nhớ" nằm ở localStorage (bền qua lần đóng tab), phiên
      // thường nằm ở sessionStorage (chỉ trong tab). Ưu tiên kho bền trước.
      const raw = localStorage.getItem(SESSION_KEY) || sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const s = JSON.parse(raw);
      // Phiên đã lưu chỉ có giá trị khi Firebase vẫn còn đúng tài khoản đó
      // đang đăng nhập (tránh khôi phục nhầm sang tài khoản khác).
      if (DB.isFirebase() && typeof firebase !== "undefined" && firebase.auth) {
        const fu = firebase.auth().currentUser;
        if (!fu) return null;
        const fuName = fu.email ? fu.email.split("@")[0] : "";
        if (fuName && fuName !== s.username) {
          try { localStorage.removeItem(SESSION_KEY); } catch (e) { /* bỏ qua */ }
          try { sessionStorage.removeItem(SESSION_KEY); } catch (e) { /* bỏ qua */ }
          return null;
        }
      }
      const emp = DB.get().employees.find((e) => e.username === s.username);
      if (emp) { currentUser = emp; return emp; }
    } catch (e) { /* hết phiên */ }
    return null;
  }
  function me() { return currentUser; }
  // Quản lý Nhân viên là quyền riêng của admin: dù hồ sơ nhân viên có
  // tick ô này thì nhân viên vẫn không được vào tab Nhân viên. Chỉ admin
  // mới được cấp tài khoản, đổi tên và đổi mật khẩu cho nhân viên.
  function can(perm) {
    if (!currentUser) return false;
    if (perm === "employees") return currentUser.role === "Quản trị";
    return currentUser.role === "Quản trị" || (currentUser.permissions || []).includes(perm);
  }
  function rememberedUser() { try { return localStorage.getItem(REMEMBER_KEY) || ""; } catch (e) { return ""; } }
  function setRememberedUser(username, remember) {
    try { if (remember) localStorage.setItem(REMEMBER_KEY, username); else localStorage.removeItem(REMEMBER_KEY); } catch (e) { /* bỏ qua */ }
  }
  // Thông báo lỗi Firebase Auth bằng tiếng Việt (dùng chung cho đăng nhập,
  // tạo tài khoản và đổi mật khẩu).
  function firebaseErr(code) {
    return {
      "auth/invalid-email": "Tên đăng nhập chưa đúng định dạng.",
      "auth/user-not-found": "Tên đăng nhập hoặc mật khẩu chưa đúng.",
      "auth/wrong-password": "Tên đăng nhập hoặc mật khẩu chưa đúng.",
      "auth/invalid-credential": "Tên đăng nhập hoặc mật khẩu chưa đúng.",
      "auth/user-disabled": "Tài khoản này đã bị khóa.",
      "auth/too-many-requests": "Đăng nhập sai quá nhiều lần. Thử lại sau ít phút.",
      "auth/network-request-failed": "Không có mạng. Kiểm tra kết nối rồi thử lại.",
      "auth/email-already-in-use": "Tài khoản đăng nhập này đã tồn tại.",
      "auth/weak-password": "Mật khẩu phải từ 6 ký tự trở lên.",
      "auth/operation-not-allowed": "Chưa bật đăng nhập Email/Mật khẩu trong Firebase.",
      "auth/requires-recent-login": "Phiên đăng nhập đã cũ. Đăng xuất rồi đăng nhập lại, sau đó đổi mật khẩu.",
    }[code] || ("Không thực hiện được" + (code ? " (" + code + ")" : "") + ".");
  }

  // Tạo tài khoản đăng nhập Firebase Auth cho nhân viên (chế độ Firebase).
  // Dùng app phụ để tạo tài khoản mà không đăng xuất tài khoản đang dùng.
  // Trả {ok:true, created:true} khi tạo mới, {ok:true, created:false} khi
  // tài khoản đã tồn tại từ trước.
  async function createLoginAccount(username, password) {
    if (!DB.isFirebase() || typeof firebase === "undefined") return { ok: true, created: false };
    const email = (username || "").includes("@") ? username.toLowerCase() : username.toLowerCase() + "@komati.local";
    let secondary = null;
    try {
      secondary = firebase.initializeApp(window.KOMATI_FIREBASE_CONFIG, "komati-secondary-" + Date.now());
      const cred = await secondary.auth().createUserWithEmailAndPassword(email, password);
      return { ok: true, created: true, uid: cred && cred.user ? cred.user.uid : "" };
    } catch (e) {
      if (e && e.code === "auth/email-already-in-use") return { ok: true, created: false, existed: true, uid: "" };
      return { ok: false, message: firebaseErr(e && e.code) };
    } finally {
      if (secondary) { try { await secondary.delete(); } catch (e) { /* bỏ qua */ } }
    }
  }

  async function setPassword(emp, newPassword, currentPassword) {
    // Chế độ Firebase: mật khẩu đăng nhập nằm ở Firebase Auth, không nằm ở
    // bản ghi nhân viên. Chỉ ADMIN mới được gọi hàm này (giao diện đã chặn
    // nhân viên); admin đổi được mật khẩu của chính mình lẫn của nhân viên.
    // - Đổi cho chính mình: updatePassword trên tài khoản đang đăng nhập.
    // - Đổi cho người khác: Firebase không cho đổi mật khẩu của người khác
    //   từ tài khoản của mình, nên đăng nhập hộ bằng mật khẩu hiện tại của
    //   nhân viên đó trên app phụ rồi đổi (admin cấp mật khẩu nên biết mật
    //   khẩu hiện tại; nhân viên không được tự đổi nên mật khẩu không trôi).
    //   Tài khoản đăng nhập chưa có thì tạo mới bằng mật khẩu mới.
    if (DB.isFirebase() && typeof firebase !== "undefined") {
      const me = firebase.auth().currentUser;
      const myName = me && me.email ? me.email.split("@")[0] : "";
      const target = (emp.username || "").split("@")[0];
      if (me && myName && target && myName === target) {
        try {
          await me.updatePassword(newPassword);
          return { ok: true, changed: true };
        } catch (e) {
          return { ok: false, message: firebaseErr(e && e.code) };
        }
      }
      const res = await createLoginAccount(emp.username, newPassword);
      if (!res.ok) return res;
      if (res.created) return { ok: true, created: true };
      const email = (emp.username || "").includes("@") ? emp.username.toLowerCase() : emp.username.toLowerCase() + "@komati.local";
      let secondary = null;
      try {
        secondary = firebase.initializeApp(window.KOMATI_FIREBASE_CONFIG, "komati-secondary-" + Date.now());
        const cred = await secondary.auth().signInWithEmailAndPassword(email, currentPassword || "");
        await cred.user.updatePassword(newPassword);
        return { ok: true, changed: true };
      } catch (e) {
        const code = e && e.code ? String(e.code) : "";
        if (code === "auth/wrong-password" || code === "auth/invalid-credential" || code === "auth/user-not-found")
          return { ok: false, message: "Mật khẩu hiện tại của nhân viên chưa đúng. Kiểm tra lại mật khẩu nhân viên đang dùng." };
        return { ok: false, message: firebaseErr(code) };
      } finally {
        if (secondary) {
          try { await secondary.auth().signOut(); } catch (e) { /* bỏ qua */ }
          try { await secondary.delete(); } catch (e) { /* bỏ qua */ }
        }
      }
    }
    const salt = makeSalt();
    emp.salt = salt;
    emp.passwordHash = await hashPassword(newPassword, salt);
    await DB.put("employees", emp);
    return { ok: true, changed: true };
  }

  return { PERMISSIONS, ROLE_PRESETS, ensureAdmin, login, logout, restoreSession, me, can, rememberedUser, setRememberedUser, setPassword, createLoginAccount };
})();
