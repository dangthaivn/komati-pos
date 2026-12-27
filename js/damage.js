/* KOMATI Pos — Phân hệ Xuất hủy hàng hóa (Danh sách lịch sử + Tạo/Sửa phiếu 2 cột).
 * Tương thích ngược 100% với schema products (units, lots, expiryDate),
 * DB.put/remove/getDoc/deductFromLot/restoreToLot và phân quyền Auth hiện có. */
(function () {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  let dmWired = false;
  let dmMode = "list"; // "list" | "editor"
  let dmDraft = null;  // bản nháp phiếu đang tạo/sửa
  let dmSaving = false;
  let dmSuggestItems = [];
  let dmSuggestIdx = -1;

  // Quyền duyệt Hoàn thành & Hủy phiếu đã hoàn thành: chỉ Quản trị viên.
  function canApproveDamage() {
    const me = Auth.me();
    return !!me && (me.role === "Quản trị" || me.role === "Quản lý");
  }

  function todayStr() {
    return DB.todayStr();
  }

  function fmtDateTime(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function fmtDateShort(ymd) {
    if (!ymd) return "Không HSD";
    const parts = String(ymd).split("-");
    if (parts.length !== 3) return String(ymd);
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }

  // Số ngày còn lại đến HSD (< 0 là đã hết hạn, <= 30 là sắp hết hạn).
  function daysUntilExpiry(ymd) {
    if (!ymd) return null;
    const t = new Date(todayStr() + "T00:00:00");
    const e = new Date(ymd + "T00:00:00");
    if (isNaN(e.getTime())) return null;
    return Math.round((e - t) / 86400000);
  }

  function lotExpiryClass(ymd) {
    const d = daysUntilExpiry(ymd);
    if (d === null) return "";
    if (d < 0) return "is-expired";
    if (d <= 30) return "is-soon";
    return "";
  }

  function lotExpiryTag(ymd) {
    const d = daysUntilExpiry(ymd);
    if (d === null) return "Không HSD";
    const label = fmtDateShort(ymd);
    if (d < 0) return `${label} (Hết hạn)`;
    if (d === 0) return `${label} (Hết hôm nay)`;
    if (d <= 30) return `${label} (Còn ${d} ngày)`;
    return label;
  }

  // Kiểm tra sản phẩm có quản lý lô/HSD thực sự hay không (hàng tươi không HSD -> false).
  function hasManagedLots(p) {
    if (!p || !Array.isArray(p.lots) || !p.lots.length) return false;
    return p.lots.length > 1 || p.lots.some((l) => !!l.expiryDate);
  }

  // Lấy danh sách lô đang có tồn > 0, sắp xếp lô hết hạn / sắp hết hạn lên trên cùng.
  function getAvailableLots(p) {
    if (!p || !Array.isArray(p.lots)) return [];
    return p.lots
      .filter((l) => (parseFloat(l.qty) || 0) > 0)
      .slice()
      .sort((a, b) => String(a.expiryDate || "9999-99-99").localeCompare(String(b.expiryDate || "9999-99-99")));
  }

  // Danh sách ĐVT của sản phẩm: đơn vị cơ bản (factor = 1) + các đơn vị quy đổi (p.units).
  function getUnitOptions(p) {
    const baseName = (p && p.unit) ? String(p.unit) : "Cái";
    const opts = [{ name: baseName, factor: 1 }];
    if (p && Array.isArray(p.units)) {
      p.units.forEach((u) => {
        const f = parseFloat(u && u.factor);
        if (u && u.name && f > 0) opts.push({ name: String(u.name), factor: f });
      });
    }
    return opts;
  }

  function isDecimalUnit(unitName) {
    const u = String(unitName || "").trim().toLowerCase();
    return u === "kg" || u === "lít" || u === "lit" || u === "l" || u === "m" || u === "mét";
  }

  function qtyStepFor(unitName) {
    return isDecimalUnit(unitName) ? "0.001" : "1";
  }

  function statusBadgeHTML(status) {
    if (status === "completed") return `<span class="dm-badge dm-badge-completed">Hoàn thành</span>`;
    if (status === "cancelled") return `<span class="dm-badge dm-badge-cancelled">Đã hủy</span>`;
    return `<span class="dm-badge dm-badge-draft">Phiếu tạm</span>`;
  }

  // Sinh mã phiếu tự động dạng XH00001, chống trùng theo danh sách hiện có.
  function nextDamageCode() {
    const list = (DB.get().damageReceipts || []);
    let maxN = 0;
    const used = new Set();
    list.forEach((r) => {
      if (r && r.code) {
        used.add(String(r.code).toUpperCase());
        const m = String(r.code).match(/^XH(\d+)$/i);
        if (m) maxN = Math.max(maxN, parseInt(m[1], 10) || 0);
      }
    });
    let n = maxN + 1;
    let code = "XH" + String(n).padStart(5, "0");
    while (used.has(code)) {
      n++;
      code = "XH" + String(n).padStart(5, "0");
    }
    return code;
  }

  // Tính lại các con số trên 1 dòng hàng xuất hủy.
  function recalcLine(line, prod) {
    const factor = parseFloat(line.unitFactor) > 0 ? parseFloat(line.unitFactor) : 1;
    const baseCost = prod ? (Number(prod.costPrice) || 0) : (Number(line.baseCostPrice) || 0);
    line.baseCostPrice = baseCost;
    line.costPrice = Math.round(baseCost * factor);

    if (prod && hasManagedLots(prod)) {
      line.hasLots = true;
      const sumBase = DB.roundQty((line.lots || []).reduce((s, l) => s + (Math.max(0, parseFloat(l.qty) || 0)), 0));
      line.baseQty = sumBase;
      line.qty = DB.roundQty(sumBase / factor);
    } else {
      line.hasLots = false;
      const q = Math.max(0, parseFloat(line.qty) || 0);
      line.qty = DB.roundQty(q);
      line.baseQty = DB.roundQty(q * factor);
    }
    line.totalValue = Math.round(line.baseQty * baseCost);
    return line;
  }

  // Kiểm tra lỗi vượt tồn trên 1 dòng (dùng cho UI và trước khi Hoàn thành).
  function validateLine(line, prod) {
    if (!prod) return "Sản phẩm không còn tồn tại trong kho.";
    if (line.hasLots) {
      if (!line.lots || !line.lots.length) return "Vui lòng chọn ít nhất 1 lô hàng cần xuất hủy.";
      for (const l of line.lots) {
        const q = parseFloat(l.qty) || 0;
        if (q <= 0) return `Nhập số lượng hủy > 0 cho ${l.lotCode || "lô đã chọn"}.`;
        const realLot = (prod.lots || []).find((x) => x.id === l.lotId);
        const avail = realLot ? DB.roundQty(parseFloat(realLot.qty) || 0) : 0;
        if (q > avail + 1e-6) return `${l.lotCode || "Lô"} chỉ còn tồn ${avail} ${prod.unit || ""} (không thể hủy ${q}).`;
      }
      if (line.baseQty <= 0) return "Tổng số lượng hủy phải lớn hơn 0.";
      return "";
    }
    if (line.baseQty <= 0) return "Nhập số lượng hủy lớn hơn 0.";
    const availStock = DB.roundQty(prod.stock || 0);
    if (line.baseQty > availStock + 1e-6) {
      return `Vượt tồn kho hiện tại (còn ${availStock} ${prod.unit || ""}).`;
    }
    return "";
  }

  // ==================== MÀN HÌNH 1: DANH SÁCH PHIẾU ====================
  function getTimeBounds() {
    const mode = $("#dmTimeFilter") ? $("#dmTimeFilter").value : "month";
    const now = new Date();
    const today = todayStr();
    if (mode === "today") return { from: today, to: today };
    if (mode === "7days") {
      const d = new Date(now);
      d.setDate(d.getDate() - 6);
      return { from: DB.todayStr(d), to: today };
    }
    if (mode === "month") {
      const first = new Date(now.getFullYear(), now.getMonth(), 1);
      return { from: DB.todayStr(first), to: today };
    }
    return {
      from: ($("#dmFromDate") && $("#dmFromDate").value) || "",
      to: ($("#dmToDate") && $("#dmToDate").value) || "",
    };
  }

  function renderList() {
    const db = DB.get();
    const all = (db.damageReceipts || []).slice();
    const q = $("#dmSearch") ? $("#dmSearch").value : "";
    const status = $("#dmStatusFilter") ? $("#dmStatusFilter").value : "all";
    const { from, to } = getTimeBounds();

    const loadOlderBtn = $("#dmLoadOlderBtn");
    if (loadOlderBtn) {
      loadOlderBtn.hidden = !DB.isFirebase() || DB.isFullHistoryLoaded();
    }

    const filtered = all.filter((r) => {
      if (status !== "all" && (r.status || "draft") !== status) return false;
      const d = r.date || (r.createdAt ? String(r.createdAt).slice(0, 10) : "");
      if (from && d && d < from) return false;
      if (to && d && d > to) return false;
      if (q && q.trim()) {
        const fields = [
          r.code,
          r.note,
          r.createdByName,
          ...(r.items || []).flatMap((it) => [it.name, it.code, it.note]),
        ];
        if (!matchKeywords(fields, q)) return false;
      }
      return true;
    }).sort((a, b) => String(b.createdAt || b.date || "").localeCompare(String(a.createdAt || a.date || "")));

    // Tóm tắt tính trên các phiếu ở trạng thái Hoàn thành trong kỳ lọc.
    const completed = filtered.filter((r) => r.status === "completed");
    const totalQty = DB.roundQty(completed.reduce((s, r) => s + (parseFloat(r.totalQty) || 0), 0));
    const totalVal = Math.round(completed.reduce((s, r) => s + (Number(r.totalValue) || 0), 0));
    const summaryEl = $("#dmSummaryBar");
    if (summaryEl) {
      summaryEl.innerHTML = `
        <span class="dm-summary-item"><span class="muted">Hoàn thành:</span> <b>${completed.length}</b></span>
        <span class="dm-summary-item"><span class="muted">Tổng SL hủy:</span> <b>${totalQty.toLocaleString("vi-VN")}</b></span>
        <span class="dm-summary-item is-danger"><span class="muted">Giá trị hủy:</span> <b>${fmt(totalVal)}đ</b></span>
      `;
    }

    const tbody = $("#dmListTable");
    if (!tbody) return;
    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="8" class="muted" style="text-align:center;padding:28px">Chưa có phiếu xuất hủy nào trong kỳ lọc.</td></tr>`;
      return;
    }

    const isAdmin = canApproveDamage();
    tbody.innerHTML = filtered.map((r) => {
      const itemsCount = (r.items || []).length;
      const qtyShow = DB.roundQty(parseFloat(r.totalQty) || 0).toLocaleString("vi-VN");
      const valShow = fmt(Math.round(Number(r.totalValue) || 0)) + "đ";
      const st = r.status || "draft";
      let acts = "";
      if (st === "draft") {
        acts = `
          <button type="button" class="btn btn-outline btn-sm" data-dm-act="edit" data-id="${esc(r.id)}" title="Mở sửa phiếu tạm">${icon("pencil", 14)} Sửa</button>
          <button type="button" class="btn btn-outline btn-sm" data-dm-act="delete" data-id="${esc(r.id)}" style="color:var(--red)" title="Xóa phiếu tạm">${icon("trash-2", 14)}</button>
        `;
      } else if (st === "completed") {
        acts = `
          <button type="button" class="btn btn-outline btn-sm" data-dm-act="view" data-id="${esc(r.id)}" title="Xem chi tiết">${icon("eye", 14)} Xem</button>
          ${isAdmin ? `<button type="button" class="btn btn-outline btn-sm" data-dm-act="cancel" data-id="${esc(r.id)}" style="color:var(--red)" title="Hủy phiếu và hoàn trả tồn kho">Hủy phiếu</button>` : ""}
        `;
      } else {
        acts = `<button type="button" class="btn btn-outline btn-sm" data-dm-act="view" data-id="${esc(r.id)}" title="Xem chi tiết">${icon("eye", 14)} Xem</button>`;
      }
      return `<tr>
        <td><b class="dm-num">${esc(r.code || "—")}</b></td>
        <td class="dm-num">${esc(fmtDateTime(r.createdAt || r.date))}</td>
        <td>${esc(r.createdByName || "—")}</td>
        <td class="num dm-num">${itemsCount} món / <b>${qtyShow}</b></td>
        <td class="num dm-num"><b style="color:${st === "cancelled" ? "var(--muted)" : "var(--red)"}">${valShow}</b></td>
        <td class="dm-note-col">${esc(r.note || "—")}</td>
        <td class="ctr">${statusBadgeHTML(st)}</td>
        <td class="ctr"><div class="dm-act-btns">${acts}</div></td>
      </tr>`;
    }).join("");
  }

  // Modal xem chi tiết phiếu (Hoàn thành / Đã hủy).
  function openDetailModal(receipt) {
    if (!receipt) return;
    const rows = (receipt.items || []).map((it, idx) => {
      const lotsInfo = Array.isArray(it.lots) && it.lots.length
        ? `<div class="muted" style="font-size:12px;margin-top:3px">Lô: ${it.lots.map((l) => `${esc(l.lotCode || "Lô")} (${fmtDateShort(l.expiryDate)}) × ${DB.roundQty(l.qty)}`).join(" · ")}</div>`
        : "";
      const noteInfo = it.note ? `<div class="muted" style="font-size:12px;margin-top:2px">Lý do: ${esc(it.note)}</div>` : "";
      return `<tr>
        <td class="ctr">${idx + 1}</td>
        <td>${esc(it.code || "")}</td>
        <td><b>${esc(it.name || "")}</b>${lotsInfo}${noteInfo}</td>
        <td>${esc(it.unit || "")}</td>
        <td class="num dm-num">${DB.roundQty(it.qty || 0).toLocaleString("vi-VN")}</td>
        <td class="num dm-num">${fmt(it.costPrice || 0)}</td>
        <td class="num dm-num"><b>${fmt(it.totalValue || 0)}đ</b></td>
      </tr>`;
    }).join("");

    const cancelMeta = receipt.status === "cancelled"
      ? `<p class="muted" style="margin:6px 0 0;color:var(--red)">Đã hủy bởi <b>${esc(receipt.cancelledByName || "Quản trị")}</b> lúc ${esc(fmtDateTime(receipt.cancelledAt))} (đã hoàn trả tồn kho).</p>`
      : "";
    const completeMeta = receipt.status === "completed" && receipt.completedAt
      ? `<p class="muted" style="margin:4px 0 0">Hoàn thành bởi <b>${esc(receipt.completedByName || receipt.createdByName || "Quản trị")}</b> lúc ${esc(fmtDateTime(receipt.completedAt))}.</p>`
      : "";

    const card = openModal(`
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <h3 style="margin:0">${icon("package-x", 18, "ico-red")} Chi tiết phiếu xuất hủy ${esc(receipt.code || "")}</h3>
        ${statusBadgeHTML(receipt.status)}
      </div>
      <div class="muted" style="margin:8px 0 10px;font-size:13.5px">
        Người tạo: <b>${esc(receipt.createdByName || "—")}</b> · Thời gian: ${esc(fmtDateTime(receipt.createdAt || receipt.date))}
        ${receipt.note ? `<br>Ghi chú: <b>${esc(receipt.note)}</b>` : ""}
        ${completeMeta}
        ${cancelMeta}
      </div>
      <div style="max-height:52vh;overflow:auto;border:1px solid var(--line);border-radius:10px">
        <table class="tbl" style="min-width:560px">
          <thead><tr><th class="ctr">STT</th><th>Mã hàng</th><th>Tên hàng</th><th>ĐVT</th><th class="num">SL hủy</th><th class="num">Giá vốn</th><th class="num">Giá trị hủy</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:20px;margin-top:12px;font-size:14.5px">
        <span>Tổng SL hủy: <b class="dm-num">${DB.roundQty(receipt.totalQty || 0).toLocaleString("vi-VN")}</b></span>
        <span>Tổng giá trị hủy: <b class="dm-num" style="color:var(--red)">${fmt(Math.round(Number(receipt.totalValue) || 0))}đ</b></span>
      </div>
      <div class="modal-actions">
        ${receipt.status === "completed" && canApproveDamage() ? `<button type="button" class="btn btn-danger" id="dmModalCancelBtn">Hủy phiếu &amp; hoàn kho</button>` : ""}
        <button type="button" class="btn btn-primary" id="dmModalCloseBtn">Đóng</button>
      </div>
    `, "xl");

    $("#dmModalCloseBtn", card).onclick = () => closeModal();
    const cBtn = $("#dmModalCancelBtn", card);
    if (cBtn) {
      cBtn.onclick = async () => {
        closeModal();
        await cancelCompletedReceipt(receipt.id);
      };
    }
  }

  // ==================== MÀN HÌNH 2: TẠO / SỬA PHIẾU ====================
  function switchPane(mode) {
    dmMode = mode;
    const listPane = $("#dmListPane");
    const editPane = $("#dmEditorPane");
    if (listPane) listPane.hidden = mode !== "list";
    if (editPane) editPane.hidden = mode !== "editor";
    if (mode === "list") renderList();
    else renderEditor();
    window.scrollTo({ top: 0 });
  }

  function openNewReceipt() {
    const me = Auth.me();
    const now = new Date().toISOString();
    dmDraft = {
      id: null,
      code: nextDamageCode(),
      date: todayStr(),
      createdAt: now,
      createdById: me ? me.id : "",
      createdByName: me ? (me.name || me.username || "Nhân viên") : "Nhân viên",
      status: "draft",
      note: "",
      items: [],
    };
    switchPane("editor");
    setTimeout(() => { const inp = $("#dmProdSearch"); if (inp) inp.focus(); }, 60);
  }

  function openEditReceipt(id) {
    const r = (DB.get().damageReceipts || []).find((x) => x.id === id);
    if (!r) { notify("Không tìm thấy phiếu xuất hủy."); return; }
    if (r.status !== "draft") { openDetailModal(r); return; }
    // Clone sâu để không sửa trực tiếp vào store trước khi bấm Lưu.
    dmDraft = JSON.parse(JSON.stringify(r));
    dmDraft.items = (dmDraft.items || []).map((it) => {
      const prod = (DB.get().products || []).find((p) => p.id === it.productId);
      return recalcLine(it, prod);
    });
    switchPane("editor");
  }

  function addProductToDraft(prod) {
    if (!dmDraft || !prod) return;
    if (prod.isBundle) { notify("Không xuất hủy trực tiếp giỏ quà/combo. Hãy xuất hủy từng mặt hàng thành phần."); return; }
    DB.ensureLots(prod);

    const existingIdx = dmDraft.items.findIndex((it) => it.productId === prod.id);
    if (existingIdx >= 0) {
      const ex = dmDraft.items[existingIdx];
      if (!hasManagedLots(prod)) {
        const avail = DB.roundQty(prod.stock || 0);
        const step = isDecimalUnit(ex.unit) ? 0.5 : 1;
        const nextQty = DB.roundQty((parseFloat(ex.qty) || 0) + step);
        if (nextQty * (ex.unitFactor || 1) <= avail + 1e-6) {
          ex.qty = nextQty;
          recalcLine(ex, prod);
        } else {
          notify(`"${prod.name}" đã có trong phiếu và đạt mức tồn kho hiện tại (${avail} ${prod.unit || ""}).`);
        }
      } else {
        notify(`"${prod.name}" đã có trong phiếu. Bạn có thể chọn thêm lô hoặc chỉnh SL trực tiếp ở dòng bên dưới.`);
      }
      renderEditorLines();
      renderEditorTotals();
      return;
    }

    const managed = hasManagedLots(prod);
    const availLots = getAvailableLots(prod);
    const selectedLots = [];
    if (managed && availLots.length) {
      // Tự chọn sẵn lô sắp/đã hết hạn đầu tiên với SL mặc định = min(1, tồn lô).
      const first = availLots[0];
      const defQty = DB.roundQty(Math.min(1, parseFloat(first.qty) || 0));
      if (defQty > 0) {
        selectedLots.push({
          lotId: first.id,
          lotCode: first.code || "Lô A",
          expiryDate: first.expiryDate || null,
          qty: defQty,
        });
      }
    }

    const baseAvail = DB.roundQty(prod.stock || 0);
    const defaultQty = managed ? 0 : (baseAvail > 0 ? DB.roundQty(Math.min(1, baseAvail)) : 0);

    const line = {
      productId: prod.id,
      code: prod.code || "",
      name: prod.name || "",
      unit: prod.unit || "Cái",
      baseUnit: prod.unit || "Cái",
      unitFactor: 1,
      qty: defaultQty,
      baseQty: defaultQty,
      baseCostPrice: Number(prod.costPrice) || 0,
      costPrice: Math.round(Number(prod.costPrice) || 0),
      totalValue: 0,
      note: "",
      hasLots: managed,
      lots: selectedLots,
    };
    recalcLine(line, prod);
    dmDraft.items.push(line);
    renderEditorLines();
    renderEditorTotals();
  }

  function renderEditor() {
    if (!dmDraft) return;
    const titleEl = $("#dmEditorTitle");
    if (titleEl) titleEl.textContent = dmDraft.id ? `Sửa phiếu xuất hủy ${dmDraft.code}` : "Tạo phiếu xuất hủy";
    const metaCreator = $("#dmMetaCreator");
    if (metaCreator) metaCreator.textContent = dmDraft.createdByName || "—";
    const metaTime = $("#dmMetaTime");
    if (metaTime) metaTime.textContent = fmtDateTime(dmDraft.createdAt);
    const metaCode = $("#dmMetaCode");
    if (metaCode) metaCode.textContent = dmDraft.code || "—";
    const metaStatus = $("#dmMetaStatus");
    if (metaStatus) metaStatus.innerHTML = statusBadgeHTML(dmDraft.status || "draft");
    const noteEl = $("#dmVoucherNote");
    if (noteEl && noteEl.value !== (dmDraft.note || "")) noteEl.value = dmDraft.note || "";

    // Phân quyền nút Hoàn thành.
    const isAdmin = canApproveDamage();
    const completeBtn = $("#dmCompleteBtn");
    const staffHint = $("#dmStaffHint");
    if (completeBtn) {
      completeBtn.disabled = !isAdmin;
      completeBtn.title = isAdmin ? "Hoàn thành và trừ tồn kho" : "Chỉ Quản trị viên mới có quyền Hoàn thành phiếu xuất hủy";
    }
    if (staffHint) {
      if (!isAdmin) {
        staffHint.hidden = false;
        staffHint.textContent = "Tài khoản nhân viên chỉ được Lưu tạm. Quản trị viên sẽ kiểm tra và bấm Hoàn thành để trừ tồn kho.";
      } else {
        staffHint.hidden = true;
      }
    }

    renderEditorLines();
    renderEditorTotals();
  }

  function renderEditorTotals() {
    if (!dmDraft) return;
    const totalQty = DB.roundQty(dmDraft.items.reduce((s, it) => s + (parseFloat(it.qty) || 0), 0));
    const totalVal = Math.round(dmDraft.items.reduce((s, it) => s + (Number(it.totalValue) || 0), 0));
    const qtyEl = $("#dmTotalQty");
    if (qtyEl) qtyEl.textContent = totalQty.toLocaleString("vi-VN");
    const valEl = $("#dmTotalVal");
    if (valEl) valEl.textContent = fmt(totalVal) + "đ";
  }

  function renderEditorLines() {
    const tbody = $("#dmLinesBody");
    const emptyEl = $("#dmLinesEmpty");
    if (!tbody || !dmDraft) return;

    if (!dmDraft.items.length) {
      tbody.innerHTML = "";
      if (emptyEl) emptyEl.hidden = false;
      return;
    }
    if (emptyEl) emptyEl.hidden = true;

    const products = DB.get().products || [];
    const html = dmDraft.items.map((line, idx) => {
      const prod = products.find((p) => p.id === line.productId);
      if (prod) DB.ensureLots(prod);
      recalcLine(line, prod);
      const errMsg = validateLine(line, prod);
      const unitOpts = getUnitOptions(prod || { unit: line.baseUnit || line.unit });
      const unitCell = unitOpts.length > 1
        ? `<select class="dm-unit-select" data-idx="${idx}">${unitOpts.map((u) => `<option value="${esc(u.name)}" data-factor="${u.factor}" ${u.name === line.unit ? "selected" : ""}>${esc(u.name)}</option>`).join("")}</select>`
        : `<span>${esc(line.unit || "")}</span>`;

      const stockText = prod ? `Tồn: ${DB.roundQty(prod.stock || 0)} ${esc(prod.unit || "")}` : "Không tìm thấy SP";
      const qtyReadonly = line.hasLots ? "readonly" : "";
      const qtyCls = `dm-qty-input${line.hasLots ? " is-readonly" : ""}${errMsg ? " is-error" : ""}`;

      let lotRowHtml = "";
      if (prod && hasManagedLots(prod)) {
        const availLots = getAvailableLots(prod);
        const pickedIds = new Set((line.lots || []).map((l) => l.lotId));
        const unpicked = availLots.filter((l) => !pickedIds.has(l.id));
        const pickerHtml = availLots.length
          ? `<select class="dm-lot-picker" data-idx="${idx}" aria-label="Chọn lô hàng">
              <option value="">+ Chọn lô (${unpicked.length} lô còn tồn)</option>
              ${unpicked.map((l) => `<option value="${esc(l.id)}">${esc(l.code || "Lô")} · ${esc(lotExpiryTag(l.expiryDate))} · Tồn: ${DB.roundQty(l.qty)}</option>`).join("")}
            </select>`
          : `<span class="muted" style="font-size:12.5px;color:var(--red)">Sản phẩm hiện không còn lô nào có tồn &gt; 0.</span>`;

        const chipsHtml = (line.lots || []).map((l, lIdx) => {
          const realLot = (prod.lots || []).find((x) => x.id === l.lotId);
          const avail = realLot ? DB.roundQty(parseFloat(realLot.qty) || 0) : 0;
          const cls = lotExpiryClass(l.expiryDate);
          const over = (parseFloat(l.qty) || 0) > avail + 1e-6;
          return `<span class="dm-lot-chip ${cls}" title="Tồn hiện có: ${avail} ${esc(prod.unit || "")}">
            <span><b>${esc(l.lotCode || "Lô")}</b> · ${esc(fmtDateShort(l.expiryDate))} (Tồn: ${avail})</span>
            <span>SL:</span>
            <input type="number" class="dm-lot-chip-qty${over ? " is-error" : ""}" data-idx="${idx}" data-lidx="${lIdx}" min="0" max="${avail}" step="${qtyStepFor(prod.unit)}" value="${l.qty}">
            <button type="button" class="dm-lot-chip-del" data-idx="${idx}" data-lidx="${lIdx}" title="Bỏ lô này" aria-label="Bỏ lô">${icon("x", 13)}</button>
          </span>`;
        }).join("");

        lotRowHtml = `<tr class="dm-lot-row" data-idx="${idx}">
          <td colspan="2"></td>
          <td colspan="6">
            <div class="dm-lot-box">
              ${pickerHtml}
              <div class="dm-lot-chips">${chipsHtml}</div>
            </div>
          </td>
        </tr>`;
      }

      return `<tr data-idx="${idx}">
        <td class="dm-col-del"><button type="button" class="dm-del-btn" data-dm-del="${idx}" title="Xóa dòng">${icon("trash-2", 15)}</button></td>
        <td class="dm-col-stt dm-num">${idx + 1}</td>
        <td class="dm-col-code dm-num">${esc(line.code || "")}</td>
        <td class="dm-col-name">
          <div class="dm-item-name">${esc(line.name || "")}<span class="dm-item-stock">${stockText}</span></div>
          <input type="text" class="dm-line-note" data-idx="${idx}" placeholder="Ghi chú lý do hủy (dập, thối, quá hạn…)" value="${esc(line.note || "")}">
          ${errMsg ? `<div class="dm-line-err">${esc(errMsg)}</div>` : ""}
        </td>
        <td class="dm-col-unit">${unitCell}</td>
        <td class="num dm-col-qty">
          <input type="number" class="${qtyCls}" data-idx="${idx}" min="0" step="${qtyStepFor(line.unit)}" value="${line.qty}" ${qtyReadonly}>
        </td>
        <td class="num dm-col-cost dm-num">${fmt(line.costPrice || 0)}</td>
        <td class="num dm-col-val dm-num" data-val-idx="${idx}">${fmt(line.totalValue || 0)}đ</td>
      </tr>${lotRowHtml}`;
    }).join("");

    tbody.innerHTML = html;
  }

  // ==================== DROPDOWN TÌM HÀNG ====================
  function hideSuggest() {
    const box = $("#dmProdSuggest");
    if (box) box.hidden = true;
    dmSuggestItems = [];
    dmSuggestIdx = -1;
  }

  function renderSuggest(query) {
    const box = $("#dmProdSuggest");
    if (!box) return;
    const q = String(query || "").trim();
    if (!q) { hideSuggest(); return; }

    const products = (DB.get().products || []).filter((p) => !p.isBundle);
    const matches = products
      .filter((p) => matchKeywords([p.name, p.code, ...((p.lots || []).map((l) => l.code))], q))
      .slice(0, 15);

    dmSuggestItems = matches;
    dmSuggestIdx = matches.length ? 0 : -1;

    if (!matches.length) {
      box.innerHTML = `<div class="dm-suggest-empty">Không tìm thấy mặt hàng nào khớp "${esc(q)}".</div>`;
      box.hidden = false;
      return;
    }

    box.innerHTML = matches.map((p, i) => `
      <button type="button" class="dm-suggest-item${i === 0 ? " is-active" : ""}" data-sidx="${i}">
        <div>
          <div class="dm-suggest-name">${esc(p.name)}</div>
          <div class="dm-suggest-sub">${esc(p.code || "")} · ĐVT: ${esc(p.unit || "Cái")}${hasManagedLots(p) ? " · Có lô/HSD" : ""}</div>
        </div>
        <div class="dm-suggest-right">
          <div>Tồn: <b style="color:${(p.stock || 0) > 0 ? "var(--ink)" : "var(--red)"}">${DB.roundQty(p.stock || 0)}</b></div>
          <div class="muted">Vốn: ${fmt(p.costPrice || 0)}đ</div>
        </div>
      </button>
    `).join("");
    box.hidden = false;
  }

  function pickSuggest(idx) {
    const prod = dmSuggestItems[idx];
    if (!prod) return;
    addProductToDraft(prod);
    const inp = $("#dmProdSearch");
    if (inp) { inp.value = ""; inp.focus(); }
    hideSuggest();
  }

  // ==================== LƯU TẠM / HOÀN THÀNH / HỦY / XÓA ====================
  function buildPayload(status) {
    const me = Auth.me();
    const nowIso = new Date().toISOString();
    const products = DB.get().products || [];
    const items = dmDraft.items.map((it) => {
      const prod = products.find((p) => p.id === it.productId);
      recalcLine(it, prod);
      return {
        productId: it.productId,
        code: it.code || "",
        name: it.name || "",
        unit: it.unit || "Cái",
        baseUnit: it.baseUnit || it.unit || "Cái",
        unitFactor: parseFloat(it.unitFactor) > 0 ? parseFloat(it.unitFactor) : 1,
        qty: DB.roundQty(it.qty || 0),
        baseQty: DB.roundQty(it.baseQty || 0),
        baseCostPrice: Number(it.baseCostPrice) || 0,
        costPrice: Math.round(Number(it.costPrice) || 0),
        totalValue: Math.round(Number(it.totalValue) || 0),
        note: String(it.note || "").trim(),
        hasLots: !!it.hasLots,
        lots: Array.isArray(it.lots) ? it.lots.map((l) => ({
          lotId: l.lotId,
          lotCode: l.lotCode || "",
          expiryDate: l.expiryDate || null,
          qty: DB.roundQty(parseFloat(l.qty) || 0),
        })) : [],
        lotDeductions: Array.isArray(it.lotDeductions) ? it.lotDeductions : [],
      };
    });

    const totalQty = DB.roundQty(items.reduce((s, it) => s + it.qty, 0));
    const totalBaseQty = DB.roundQty(items.reduce((s, it) => s + it.baseQty, 0));
    const totalValue = Math.round(items.reduce((s, it) => s + it.totalValue, 0));

    return {
      id: dmDraft.id || DB.uid("xh"),
      code: dmDraft.code || nextDamageCode(),
      date: dmDraft.date || todayStr(),
      createdAt: dmDraft.createdAt || nowIso,
      updatedAt: nowIso,
      createdById: dmDraft.createdById || (me ? me.id : ""),
      createdByName: dmDraft.createdByName || (me ? (me.name || me.username || "Nhân viên") : "Nhân viên"),
      status,
      note: String(($("#dmVoucherNote") ? $("#dmVoucherNote").value : dmDraft.note) || "").trim(),
      items,
      totalQty,
      totalBaseQty,
      totalValue,
    };
  }

  async function saveDraft() {
    if (dmSaving || !dmDraft) return;
    if (!dmDraft.items.length) { notify("Vui lòng thêm ít nhất 1 mặt hàng trước khi lưu tạm."); return; }
    dmSaving = true;
    const btn = $("#dmSaveDraftBtn");
    const oldHtml = btn ? btn.innerHTML : "";
    if (btn) { btn.disabled = true; btn.innerHTML = `${icon("loader", 15, "ico-spin")} Đang lưu…`; }
    try {
      const payload = buildPayload("draft");
      await DB.put("damageReceipts", payload);
      dmDraft.id = payload.id;
      notify(`Đã lưu tạm phiếu xuất hủy ${payload.code} (chưa trừ tồn kho).`);
      switchPane("list");
    } catch (e) {
      console.error("Lỗi lưu tạm phiếu xuất hủy:", e);
      notify("Lưu tạm chưa thành công: " + (e && e.message ? e.message : "kiểm tra mạng rồi thử lại."));
    } finally {
      dmSaving = false;
      if (btn) { btn.disabled = false; btn.innerHTML = oldHtml; }
    }
  }

  async function completeReceipt() {
    if (dmSaving || !dmDraft) return;
    if (!canApproveDamage()) {
      notify("Chỉ Quản trị viên mới có quyền Hoàn thành phiếu xuất hủy để trừ tồn kho.");
      return;
    }
    if (!dmDraft.items.length) { notify("Vui lòng thêm ít nhất 1 mặt hàng cần xuất hủy."); return; }

    // Kiểm tra sơ bộ trên dữ liệu hiện tại trước khi xác nhận.
    const curProds = DB.get().products || [];
    for (const line of dmDraft.items) {
      const p = curProds.find((x) => x.id === line.productId);
      recalcLine(line, p);
      const err = validateLine(line, p);
      if (err) {
        renderEditorLines();
        notify(`"${line.name}": ${err}`);
        return;
      }
    }

    const preview = buildPayload("completed");
    if (!confirm(`Xác nhận HOÀN THÀNH phiếu xuất hủy ${preview.code}?\n\n• Số món: ${preview.items.length}\n• Tổng SL hủy: ${preview.totalQty}\n• Tổng giá trị hủy: ${fmt(preview.totalValue)}đ\n\nHệ thống sẽ trừ trực tiếp tồn kho sản phẩm và tồn từng lô tương ứng.`)) {
      return;
    }

    dmSaving = true;
    const btn = $("#dmCompleteBtn");
    const draftBtn = $("#dmSaveDraftBtn");
    const oldHtml = btn ? btn.innerHTML : "";
    if (btn) { btn.disabled = true; btn.innerHTML = `${icon("loader", 15, "ico-spin")} Đang trừ kho…`; }
    if (draftBtn) draftBtn.disabled = true;

    try {
      // 1. Tải bản mới nhất từ Firestore cho toàn bộ sản phẩm trong phiếu để tránh ghi đè tồn kho cũ.
      const uniquePids = [...new Set(preview.items.map((it) => it.productId))];
      const freshMap = new Map();
      for (const pid of uniquePids) {
        const fresh = await DB.getDoc("products", pid);
        if (!fresh) throw new Error(`Sản phẩm (ID: ${pid}) không còn tồn tại trên hệ thống.`);
        DB.ensureLots(fresh);
        freshMap.set(pid, JSON.parse(JSON.stringify(fresh)));
      }

      // 2. Xác thực tồn kho mới nhất và tính trừ kho trên bản clone trước khi ghi Firestore.
      for (const it of preview.items) {
        const prod = freshMap.get(it.productId);
        const err = validateLine(it, prod);
        if (err) throw new Error(`"${it.name}": ${err}`);

        const deductions = [];
        if (it.hasLots && it.lots.length) {
          for (const l of it.lots) {
            const taken = DB.deductFromLot(prod, l.lotId, l.qty);
            if (taken + 1e-6 < l.qty) {
              throw new Error(`"${it.name}" — ${l.lotCode || "Lô"} vừa thay đổi tồn kho, không đủ để trừ ${l.qty}.`);
            }
            deductions.push({ lotId: l.lotId, lotCode: l.lotCode || "", expiryDate: l.expiryDate || null, qty: DB.roundQty(taken) });
          }
        } else if (Array.isArray(prod.lots) && prod.lots.length) {
          // Hàng không hiện chọn lô nhưng có lô ngầm: trừ FEFO và lưu chi tiết để hoàn kho chính xác nếu Hủy.
          let left = it.baseQty;
          const sorted = prod.lots.slice().sort((a, b) => String(a.expiryDate || "9999").localeCompare(String(b.expiryDate || "9999")));
          for (const lot of sorted) {
            if (left <= 0) break;
            const take = Math.min(parseFloat(lot.qty) || 0, left);
            if (take > 0) {
              lot.qty = DB.roundQty((parseFloat(lot.qty) || 0) - take);
              deductions.push({ lotId: lot.id, lotCode: lot.code || "", expiryDate: lot.expiryDate || null, qty: DB.roundQty(take) });
              left = DB.roundQty(left - take);
            }
          }
          DB.recalcStock(prod);
        } else {
          prod.stock = Math.max(0, DB.roundQty((prod.stock || 0) - it.baseQty));
        }
        it.lotDeductions = deductions;
      }

      // 3. Ghi đồng bộ các sản phẩm đã trừ kho trước, sau đó ghi phiếu ở trạng thái completed.
      for (const prod of freshMap.values()) {
        await DB.put("products", prod);
      }
      const me = Auth.me();
      preview.completedAt = new Date().toISOString();
      preview.completedById = me ? me.id : "";
      preview.completedByName = me ? (me.name || me.username || "Quản trị") : "Quản trị";
      await DB.put("damageReceipts", preview);

      DB.logActivity(
        `Xuất hủy ${preview.code} (${preview.items.length} món, SL ${preview.totalQty})`,
        preview.totalValue,
        "package-x"
      );

      notify(`Đã hoàn thành phiếu xuất hủy ${preview.code} và cập nhật tồn kho.`);
      dmDraft = null;
      switchPane("list");
    } catch (e) {
      console.error("Lỗi hoàn thành phiếu xuất hủy:", e);
      notify("Chưa thể hoàn thành phiếu: " + (e && e.message ? e.message : "lỗi mạng, vui lòng thử lại."));
    } finally {
      dmSaving = false;
      if (btn) { btn.disabled = !canApproveDamage(); btn.innerHTML = oldHtml; }
      if (draftBtn) draftBtn.disabled = false;
    }
  }

  async function deleteDraftReceipt(id) {
    const r = (DB.get().damageReceipts || []).find((x) => x.id === id);
    if (!r || r.status !== "draft") return;
    if (!confirm(`Xóa phiếu tạm ${r.code}? Phiếu tạm chưa trừ tồn kho.`)) return;
    try {
      await DB.remove("damageReceipts", id);
      notify(`Đã xóa phiếu tạm ${r.code}.`);
      renderList();
    } catch (e) {
      notify("Xóa phiếu tạm chưa được: " + (e && e.message ? e.message : "kiểm tra mạng."));
    }
  }

  async function cancelCompletedReceipt(id) {
    if (!canApproveDamage()) {
      notify("Chỉ Quản trị viên mới được hủy phiếu xuất hủy đã hoàn thành.");
      return;
    }
    const r = (DB.get().damageReceipts || []).find((x) => x.id === id);
    if (!r || r.status !== "completed") return;
    if (!confirm(`Xác nhận HỦY phiếu xuất hủy ${r.code}?\n\nHệ thống sẽ tự động hoàn trả lại toàn bộ tồn kho sản phẩm và tồn từng lô đã trừ.`)) {
      return;
    }

    try {
      const uniquePids = [...new Set((r.items || []).map((it) => it.productId))];
      const freshMap = new Map();
      for (const pid of uniquePids) {
        const fresh = await DB.getDoc("products", pid);
        if (!fresh) continue;
        DB.ensureLots(fresh);
        freshMap.set(pid, JSON.parse(JSON.stringify(fresh)));
      }

      for (const it of (r.items || [])) {
        const prod = freshMap.get(it.productId);
        if (!prod) continue;
        const deds = Array.isArray(it.lotDeductions) && it.lotDeductions.length
          ? it.lotDeductions
          : (Array.isArray(it.lots) && it.lots.length ? it.lots : []);

        if (deds.length && Array.isArray(prod.lots) && prod.lots.length) {
          deds.forEach((d) => {
            const q = DB.roundQty(parseFloat(d.qty) || 0);
            if (q > 0) DB.restoreToLot(prod, d.lotId, q);
          });
        } else if (Array.isArray(prod.lots) && prod.lots.length) {
          DB.restoreToLot(prod, null, DB.roundQty(it.baseQty || it.qty || 0));
        } else {
          prod.stock = DB.roundQty((prod.stock || 0) + DB.roundQty(it.baseQty || it.qty || 0));
        }
      }

      for (const prod of freshMap.values()) {
        await DB.put("products", prod);
      }

      const me = Auth.me();
      const updated = {
        ...r,
        status: "cancelled",
        cancelledAt: new Date().toISOString(),
        cancelledById: me ? me.id : "",
        cancelledByName: me ? (me.name || me.username || "Quản trị") : "Quản trị",
      };
      await DB.put("damageReceipts", updated);

      DB.logActivity(`Hủy phiếu xuất hủy ${r.code} (hoàn tồn kho)`, r.totalValue || 0, "rotate-ccw");
      notify(`Đã hủy phiếu ${r.code} và hoàn trả đầy đủ tồn kho.`);
      renderList();
    } catch (e) {
      console.error("Lỗi hủy phiếu xuất hủy:", e);
      notify("Hủy phiếu chưa thành công: " + (e && e.message ? e.message : "kiểm tra mạng rồi thử lại."));
    }
  }

  // ==================== GẮN SỰ KIỆN 1 LẦN ====================
  function wireOnce() {
    if (dmWired) return;
    dmWired = true;

    const backToProd = $("#dmBackToProductsBtn");
    if (backToProd) backToProd.addEventListener("click", () => showView("products"));

    const createBtn = $("#dmCreateBtn");
    if (createBtn) createBtn.addEventListener("click", openNewReceipt);
    const createBtnMob = $("#dmCreateBtnMob");
    if (createBtnMob) createBtnMob.addEventListener("click", openNewReceipt);

    const refreshBtn = $("#dmRefreshBtn");
    if (refreshBtn) refreshBtn.addEventListener("click", async () => {
      if (!DB.isFirebase()) { renderList(); return; }
      refreshBtn.disabled = true;
      try {
        await DB.reloadCollections(["damageReceipts", "products"]);
        renderList();
        notify("Đã làm mới danh sách phiếu xuất hủy.");
      } catch (e) {
        notify("Làm mới chưa được, kiểm tra mạng rồi thử lại.");
      } finally {
        refreshBtn.disabled = false;
      }
    });

    const loadOlderBtn = $("#dmLoadOlderBtn");
    if (loadOlderBtn) loadOlderBtn.addEventListener("click", async () => {
      loadOlderBtn.disabled = true;
      try {
        await DB.loadFullHistory();
        renderList();
        notify("Đã tải toàn bộ lịch sử phiếu cũ hơn 60 ngày.");
      } catch (e) {
        notify("Tải lịch sử cũ chưa xong, thử lại sau.");
      } finally {
        loadOlderBtn.disabled = false;
      }
    });

    ["#dmSearch", "#dmStatusFilter", "#dmFromDate", "#dmToDate"].forEach((sel) => {
      const el = $(sel);
      if (el) el.addEventListener(sel === "#dmSearch" ? "input" : "change", renderList);
    });

    const timeSel = $("#dmTimeFilter");
    if (timeSel) timeSel.addEventListener("change", () => {
      const customBox = $("#dmCustomDates");
      if (customBox) customBox.hidden = timeSel.value !== "custom";
      if (timeSel.value === "custom") {
        const fromEl = $("#dmFromDate");
        const toEl = $("#dmToDate");
        if (fromEl && !fromEl.value) fromEl.value = todayStr();
        if (toEl && !toEl.value) toEl.value = todayStr();
      }
      renderList();
    });

    // Thao tác trên bảng danh sách phiếu
    const listTbl = $("#dmListTable");
    if (listTbl) listTbl.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-dm-act]");
      if (!btn) return;
      const act = btn.dataset.dmAct;
      const id = btn.dataset.id;
      if (act === "edit") openEditReceipt(id);
      else if (act === "delete") deleteDraftReceipt(id);
      else if (act === "cancel") cancelCompletedReceipt(id);
      else if (act === "view") {
        const r = (DB.get().damageReceipts || []).find((x) => x.id === id);
        openDetailModal(r);
      }
    });

    // Nút Quay lại từ màn hình Tạo/Sửa
    const backBtn = $("#dmEditorBackBtn");
    if (backBtn) backBtn.addEventListener("click", () => {
      if (dmDraft && dmDraft.items.length && !confirm("Quay lại danh sách? Các thay đổi chưa lưu sẽ bị bỏ qua.")) return;
      dmDraft = null;
      switchPane("list");
    });

    // Tìm kiếm hàng hóa + phím mũi tên + Enter
    const searchInp = $("#dmProdSearch");
    if (searchInp) {
      searchInp.addEventListener("input", () => renderSuggest(searchInp.value));
      searchInp.addEventListener("focus", () => { if (searchInp.value.trim()) renderSuggest(searchInp.value); });
      searchInp.addEventListener("keydown", (e) => {
        if (!dmSuggestItems.length) return;
        if (e.key === "ArrowDown") {
          e.preventDefault();
          dmSuggestIdx = (dmSuggestIdx + 1) % dmSuggestItems.length;
          $$(".dm-suggest-item").forEach((el, i) => el.classList.toggle("is-active", i === dmSuggestIdx));
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          dmSuggestIdx = (dmSuggestIdx - 1 + dmSuggestItems.length) % dmSuggestItems.length;
          $$(".dm-suggest-item").forEach((el, i) => el.classList.toggle("is-active", i === dmSuggestIdx));
        } else if (e.key === "Enter") {
          e.preventDefault();
          pickSuggest(dmSuggestIdx >= 0 ? dmSuggestIdx : 0);
        } else if (e.key === "Escape") {
          hideSuggest();
        }
      });
    }

    const suggestBox = $("#dmProdSuggest");
    if (suggestBox) suggestBox.addEventListener("click", (e) => {
      const item = e.target.closest(".dm-suggest-item");
      if (!item) return;
      pickSuggest(parseInt(item.dataset.sidx, 10));
    });

    document.addEventListener("click", (e) => {
      if (!e.target.closest(".dm-search-box")) hideSuggest();
    });

    // Quét mã vạch bằng modal quét sẵn có của app
    const scanBtn = $("#dmProdScanBtn");
    if (scanBtn) scanBtn.addEventListener("click", () => {
      if (typeof openScanModal !== "function") { notify("Trình quét mã vạch chưa sẵn sàng."); return; }
      openScanModal((code) => {
        const clean = String(code || "").trim().toLowerCase();
        const prod = (DB.get().products || []).find((p) => !p.isBundle && String(p.code || "").trim().toLowerCase() === clean);
        if (prod) {
          addProductToDraft(prod);
          notify(`Đã thêm ${prod.name}`);
        } else {
          if (searchInp) { searchInp.value = code; renderSuggest(code); searchInp.focus(); }
          notify(`Không khớp chính xác mã "${code}", đang hiển thị gợi ý gần giống.`);
        }
      }, "Đưa mã vạch mặt hàng cần xuất hủy vào khung hình.");
    });

    // Sự kiện bên trong bảng hàng xuất hủy
    const linesBody = $("#dmLinesBody");
    if (linesBody) {
      linesBody.addEventListener("click", (e) => {
        if (!dmDraft) return;
        const delBtn = e.target.closest("[data-dm-del]");
        if (delBtn) {
          const idx = parseInt(delBtn.dataset.dmDel, 10);
          dmDraft.items.splice(idx, 1);
          renderEditorLines();
          renderEditorTotals();
          return;
        }
        const chipDel = e.target.closest(".dm-lot-chip-del");
        if (chipDel) {
          const idx = parseInt(chipDel.dataset.idx, 10);
          const lidx = parseInt(chipDel.dataset.lidx, 10);
          const line = dmDraft.items[idx];
          if (line && Array.isArray(line.lots)) {
            line.lots.splice(lidx, 1);
            renderEditorLines();
            renderEditorTotals();
          }
        }
      });

      linesBody.addEventListener("change", (e) => {
        if (!dmDraft) return;
        // Đổi ĐVT quy đổi
        if (e.target.classList.contains("dm-unit-select")) {
          const idx = parseInt(e.target.dataset.idx, 10);
          const line = dmDraft.items[idx];
          const opt = e.target.selectedOptions[0];
          if (line && opt) {
            line.unit = opt.value;
            line.unitFactor = parseFloat(opt.dataset.factor) || 1;
            renderEditorLines();
            renderEditorTotals();
          }
          return;
        }
        // Chọn thêm lô hàng từ dropdown
        if (e.target.classList.contains("dm-lot-picker")) {
          const idx = parseInt(e.target.dataset.idx, 10);
          const lotId = e.target.value;
          const line = dmDraft.items[idx];
          if (!line || !lotId) return;
          const prod = (DB.get().products || []).find((p) => p.id === line.productId);
          const lot = prod && (prod.lots || []).find((l) => l.id === lotId);
          if (!lot) return;
          if (!Array.isArray(line.lots)) line.lots = [];
          if (!line.lots.some((x) => x.lotId === lot.id)) {
            line.lots.push({
              lotId: lot.id,
              lotCode: lot.code || "Lô",
              expiryDate: lot.expiryDate || null,
              qty: DB.roundQty(Math.min(1, parseFloat(lot.qty) || 0)),
            });
          }
          renderEditorLines();
          renderEditorTotals();
        }
      });

      linesBody.addEventListener("input", (e) => {
        if (!dmDraft) return;
        const idx = parseInt(e.target.dataset.idx, 10);
        const line = dmDraft.items[idx];
        if (!line) return;
        const prod = (DB.get().products || []).find((p) => p.id === line.productId);

        if (e.target.classList.contains("dm-line-note")) {
          line.note = e.target.value;
          return;
        }
        if (e.target.classList.contains("dm-qty-input") && !line.hasLots) {
          const raw = parseFloat(e.target.value);
          line.qty = isNaN(raw) ? 0 : Math.max(0, raw);
          recalcLine(line, prod);
          const valCell = linesBody.querySelector(`[data-val-idx="${idx}"]`);
          if (valCell) valCell.textContent = fmt(line.totalValue || 0) + "đ";
          const err = validateLine(line, prod);
          e.target.classList.toggle("is-error", !!err);
          const tr = e.target.closest("tr");
          if (tr) {
            let errEl = tr.querySelector(".dm-line-err");
            if (err) {
              if (!errEl) {
                errEl = document.createElement("div");
                errEl.className = "dm-line-err";
                tr.querySelector(".dm-col-name").appendChild(errEl);
              }
              errEl.textContent = err;
            } else if (errEl) {
              errEl.remove();
            }
          }
          renderEditorTotals();
          return;
        }
        if (e.target.classList.contains("dm-lot-chip-qty")) {
          const lidx = parseInt(e.target.dataset.lidx, 10);
          if (!line.lots || !line.lots[lidx]) return;
          const raw = parseFloat(e.target.value);
          line.lots[lidx].qty = isNaN(raw) ? 0 : Math.max(0, raw);
          recalcLine(line, prod);
          const mainRow = linesBody.querySelector(`tr[data-idx="${idx}"]:not(.dm-lot-row)`);
          if (mainRow) {
            const qtyInp = mainRow.querySelector(".dm-qty-input");
            if (qtyInp) qtyInp.value = line.qty;
            const valCell = mainRow.querySelector(`[data-val-idx="${idx}"]`);
            if (valCell) valCell.textContent = fmt(line.totalValue || 0) + "đ";
            const err = validateLine(line, prod);
            if (qtyInp) qtyInp.classList.toggle("is-error", !!err);
            let errEl = mainRow.querySelector(".dm-line-err");
            if (err) {
              if (!errEl) {
                errEl = document.createElement("div");
                errEl.className = "dm-line-err";
                mainRow.querySelector(".dm-col-name").appendChild(errEl);
              }
              errEl.textContent = err;
            } else if (errEl) {
              errEl.remove();
            }
          }
          const realLot = prod && (prod.lots || []).find((x) => x.id === line.lots[lidx].lotId);
          const avail = realLot ? DB.roundQty(parseFloat(realLot.qty) || 0) : 0;
          e.target.classList.toggle("is-error", line.lots[lidx].qty > avail + 1e-6);
          renderEditorTotals();
        }
      });
    }

    const noteEl = $("#dmVoucherNote");
    if (noteEl) noteEl.addEventListener("input", () => { if (dmDraft) dmDraft.note = noteEl.value; });

    const saveDraftBtn = $("#dmSaveDraftBtn");
    if (saveDraftBtn) saveDraftBtn.addEventListener("click", saveDraft);

    const completeBtn = $("#dmCompleteBtn");
    if (completeBtn) completeBtn.addEventListener("click", completeReceipt);
  }

  function renderDamageReceipts() {
    wireOnce();
    if (!dmDraft) switchPane("list");
    else switchPane(dmMode);
  }

  window.renderDamageReceipts = renderDamageReceipts;
})();
