/* KOMATI Pos — Phân hệ Nhập hàng toàn màn hình (Danh sách lịch sử + Tạo/Sửa phiếu 2 cột).
 * Tương thích ngược 100% với các phiếu stockIns cũ (dạng phẳng từng dòng),
 * nút Nhập hàng nhanh trên bảng Hàng hóa, đơn vị quy đổi p.units, nhiều lô p.lots,
 * và tính lại giá vốn bình quân theo đơn vị cơ bản. Không tạo công nợ NCC hay phiếu chi Sổ quỹ. */
(function () {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  let siWired = false;
  let siMode = "list"; // "list" | "editor"
  let siDraft = null;
  let siSaving = false;
  let siSuggestItems = [];
  let siSuggestIdx = -1;

  function canStockIn() {
    return Auth.can("products");
  }

  function canCancelStockIn() {
    const me = Auth.me();
    return !!me && me.role === "Quản trị";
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

  function hasManagedLots(p) {
    if (!p || !Array.isArray(p.lots) || !p.lots.length) return false;
    return p.lots.length > 1 || p.lots.some((l) => !!l.expiryDate);
  }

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
    if (status === "completed") return `<span class="dm-badge dm-badge-completed">Đã nhập hàng</span>`;
    if (status === "cancelled") return `<span class="dm-badge dm-badge-cancelled">Đã hủy</span>`;
    return `<span class="dm-badge dm-badge-draft">Phiếu tạm</span>`;
  }

  // Gợi ý tên lô mới tiếp theo dạng "Lô 1", "Lô 2", ... tránh trùng lô đã có trên SP và trong dòng đang nhập.
  function suggestNextLotName(prod, extraLots) {
    const used = new Set();
    ((prod && prod.lots) || []).forEach((l) => {
      if (l && l.code) used.add(String(l.code).trim().toLowerCase());
    });
    (extraLots || []).forEach((l) => {
      if (l && l.lotCode) used.add(String(l.lotCode).trim().toLowerCase());
    });
    let n = used.size + 1;
    while (used.has(("lô " + n).toLowerCase())) n++;
    return "Lô " + n;
  }

  // Sinh mã phiếu tự động dạng PN00001 (kiểm tra cả mã mới lẫn voucherCode cũ).
  function nextStockInCode() {
    const list = DB.get().stockIns || [];
    let maxN = 0;
    const used = new Set();
    list.forEach((r) => {
      const c = r && (r.code || r.voucherCode);
      if (c) {
        used.add(String(c).toUpperCase());
        const m = String(c).match(/^PN(\d{1,5})$/i);
        if (m) maxN = Math.max(maxN, parseInt(m[1], 10) || 0);
      }
    });
    let n = maxN + 1;
    let code = "PN" + String(n).padStart(5, "0");
    while (used.has(code)) {
      n++;
      code = "PN" + String(n).padStart(5, "0");
    }
    return code;
  }

  // Tương thích ngược: chuyển đổi cả phiếu mới (có items[]) lẫn bản ghi cũ (phẳng từng dòng) về 1 định dạng hiển thị thống nhất.
  function normalizeStockInRecords() {
    const raw = DB.get().stockIns || [];
    const vouchers = [];
    const legacyGroups = new Map();

    raw.forEach((doc) => {
      if (!doc) return;
      if (Array.isArray(doc.items)) {
        vouchers.push({
          ...doc,
          status: doc.status || "completed",
          supplierName: doc.supplierName || "",
          createdAt: doc.createdAt || doc.time || (doc.date ? doc.date + "T00:00:00" : ""),
          _isLegacy: false,
        });
        return;
      }
      // Phiếu cũ lưu phẳng theo từng dòng (từ Nhập hàng nhanh hoặc modal Nhập hàng cũ).
      const key = doc.voucherCode ? ("vc:" + doc.voucherCode) : ("id:" + doc.id);
      if (!legacyGroups.has(key)) {
        legacyGroups.set(key, {
          id: doc.id,
          code: doc.voucherCode || ("PN-" + String(doc.id || "").slice(-5).toUpperCase()),
          date: doc.date || (doc.time ? String(doc.time).slice(0, 10) : ""),
          createdAt: doc.time || (doc.date ? doc.date + "T00:00:00" : ""),
          createdByName: doc.createdByName || "—",
          supplierId: doc.supplierId || "",
          supplierName: doc.supplierName || "",
          status: doc.status || "completed",
          note: doc.note || "",
          items: [],
          totalQty: 0,
          totalValue: 0,
          _isLegacy: true,
          _legacyDocs: [],
        });
      }
      const g = legacyGroups.get(key);
      g._legacyDocs.push(doc);
      if (doc.status === "cancelled") g.status = "cancelled";
      const q = DB.roundQty(parseFloat(doc.qty) || 0);
      const c = Number(doc.cost) || 0;
      const val = Math.round(q * c);
      g.items.push({
        productId: doc.productId || "",
        code: "",
        name: doc.name || "",
        unit: doc.unit || "",
        baseUnit: doc.unit || "",
        unitFactor: 1,
        qty: q,
        baseQty: q,
        unitCost: c,
        baseUnitCost: c,
        totalValue: val,
        note: "",
        useLots: !!(doc.lotCode || doc.expiryDate),
        lots: (doc.lotCode || doc.expiryDate)
          ? [{ lotId: "", lotCode: doc.lotCode || "", expiryDate: doc.expiryDate || null, qty: q }]
          : [],
      });
      g.totalQty = DB.roundQty(g.totalQty + q);
      g.totalValue = Math.round(g.totalValue + val);
    });

    legacyGroups.forEach((v) => vouchers.push(v));
    return vouchers;
  }

  // Tính lại số lượng, số quy đổi cơ bản và thành tiền của 1 dòng nhập hàng.
  function recalcLine(line, prod) {
    const factor = parseFloat(line.unitFactor) > 0 ? parseFloat(line.unitFactor) : 1;
    line.unitFactor = factor;
    line.baseUnit = (prod && prod.unit) ? prod.unit : (line.baseUnit || line.unit || "Cái");

    if (line.useLots) {
      const sumBase = DB.roundQty((line.lots || []).reduce((s, l) => s + Math.max(0, parseFloat(l.qty) || 0), 0));
      line.baseQty = sumBase;
      line.qty = DB.roundQty(sumBase / factor);
    } else {
      const q = Math.max(0, parseFloat(line.qty) || 0);
      line.qty = DB.roundQty(q);
      line.baseQty = DB.roundQty(q * factor);
    }

    const unitCost = Math.max(0, Number(line.unitCost) || 0);
    line.unitCost = unitCost;
    line.baseUnitCost = factor > 0 ? (unitCost / factor) : unitCost;
    line.totalValue = Math.round(line.qty * unitCost);
    return line;
  }

  function validateLine(line, prod) {
    if (!prod) return "Sản phẩm không còn tồn tại trong kho.";
    if (line.unitCost < 0) return "Đơn giá nhập không được âm.";
    if (line.useLots) {
      if (!line.lots || !line.lots.length) return "Vui lòng khai báo ít nhất 1 lô hàng.";
      for (let i = 0; i < line.lots.length; i++) {
        const l = line.lots[i];
        const q = parseFloat(l.qty) || 0;
        if (q <= 0) return `Dòng lô #${i + 1}: nhập số lượng lớn hơn 0.`;
        if (l.mode === "new") {
          if (!String(l.lotCode || "").trim()) return `Dòng lô #${i + 1}: vui lòng nhập tên lô mới.`;
          if (!l.expiryDate) return `Dòng lô #${i + 1} (${l.lotCode}): vui lòng chọn ngày hạn sử dụng.`;
        } else if (!l.lotId) {
          return `Dòng lô #${i + 1}: vui lòng chọn lô có sẵn hoặc chọn "+ Tạo lô mới".`;
        }
      }
      if (line.baseQty <= 0) return "Tổng số lượng nhập phải lớn hơn 0.";
      return "";
    }
    if (line.baseQty <= 0) return "Nhập số lượng lớn hơn 0.";
    return "";
  }

  // ==================== MÀN HÌNH 1: DANH SÁCH LỊCH SỬ ====================
  function getTimeBounds() {
    const mode = $("#siTimeFilter") ? $("#siTimeFilter").value : "month";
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
      from: ($("#siFromDate") && $("#siFromDate").value) || "",
      to: ($("#siToDate") && $("#siToDate").value) || "",
    };
  }

  function renderList() {
    const all = normalizeStockInRecords();
    const q = $("#siSearchList") ? $("#siSearchList").value : "";
    const status = $("#siStatusFilter") ? $("#siStatusFilter").value : "all";
    const { from, to } = getTimeBounds();

    const loadOlderBtn = $("#siLoadOlderBtn");
    if (loadOlderBtn) loadOlderBtn.hidden = !DB.isFirebase() || DB.isFullHistoryLoaded();

    const filtered = all.filter((r) => {
      if (status !== "all" && (r.status || "completed") !== status) return false;
      const d = r.date || (r.createdAt ? String(r.createdAt).slice(0, 10) : "");
      if (from && d && d < from) return false;
      if (to && d && d > to) return false;
      if (q && q.trim()) {
        const fields = [
          r.code,
          r.supplierName,
          r.note,
          r.createdByName,
          ...(r.items || []).flatMap((it) => [it.name, it.code, it.note]),
        ];
        if (!matchKeywords(fields, q)) return false;
      }
      return true;
    }).sort((a, b) => String(b.createdAt || b.date || "").localeCompare(String(a.createdAt || a.date || "")));

    // Tóm tắt chỉ tính trên các phiếu Đã nhập hàng (completed) trong kỳ lọc.
    const completed = filtered.filter((r) => r.status === "completed");
    const totalQty = DB.roundQty(completed.reduce((s, r) => s + (parseFloat(r.totalQty) || 0), 0));
    const totalVal = Math.round(completed.reduce((s, r) => s + (Number(r.totalValue) || 0), 0));
    const summaryEl = $("#siSummaryBar");
    if (summaryEl) {
      summaryEl.innerHTML = `
        <span class="dm-summary-item"><span class="muted">Đã nhập:</span> <b>${completed.length}</b></span>
        <span class="dm-summary-item"><span class="muted">Tổng SL:</span> <b>${totalQty.toLocaleString("vi-VN")}</b></span>
        <span class="dm-summary-item is-brand"><span class="muted">Tổng tiền:</span> <b>${fmt(totalVal)}đ</b></span>
      `;
    }

    const tbody = $("#siListTable");
    if (!tbody) return;
    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="9" class="muted" style="text-align:center;padding:28px">Chưa có phiếu nhập hàng nào trong kỳ lọc.</td></tr>`;
      return;
    }

    const isAdmin = canCancelStockIn();
    tbody.innerHTML = filtered.map((r) => {
      const itemsCount = (r.items || []).length;
      const qtyShow = DB.roundQty(parseFloat(r.totalQty) || 0).toLocaleString("vi-VN");
      const valShow = fmt(Math.round(Number(r.totalValue) || 0)) + "đ";
      const st = r.status || "completed";
      const supDisplay = r.supplierName ? esc(r.supplierName) : `<span class="muted">-</span>`;
      const rowKey = r._isLegacy ? ("legacy|" + r.id) : r.id;

      let acts = "";
      if (st === "draft") {
        acts = `
          <button type="button" class="btn btn-outline btn-sm" data-si-act="edit" data-id="${esc(rowKey)}" title="Mở sửa tiếp phiếu tạm">${icon("pencil", 14)} Sửa</button>
          <button type="button" class="btn btn-outline btn-sm" data-si-act="delete" data-id="${esc(rowKey)}" style="color:var(--red)" title="Xóa phiếu tạm">${icon("trash-2", 14)}</button>
        `;
      } else if (st === "completed") {
        acts = `
          <button type="button" class="btn btn-outline btn-sm" data-si-act="view" data-id="${esc(rowKey)}" title="Xem chi tiết">${icon("eye", 14)} Xem</button>
          ${isAdmin ? `<button type="button" class="btn btn-outline btn-sm" data-si-act="cancel" data-id="${esc(rowKey)}" style="color:var(--red)" title="Hủy phiếu và trừ hoàn tồn kho">Hủy phiếu</button>` : ""}
        `;
      } else {
        acts = `<button type="button" class="btn btn-outline btn-sm" data-si-act="view" data-id="${esc(rowKey)}" title="Xem chi tiết">${icon("eye", 14)} Xem</button>`;
      }

      return `<tr>
        <td><b class="dm-num">${esc(r.code || "—")}</b></td>
        <td class="dm-num">${esc(fmtDateTime(r.createdAt || r.date))}</td>
        <td>${supDisplay}</td>
        <td>${esc(r.createdByName || "—")}</td>
        <td class="num dm-num">${itemsCount} món / <b>${qtyShow}</b></td>
        <td class="num dm-num"><b style="color:${st === "cancelled" ? "var(--muted)" : "var(--brand)"}">${valShow}</b></td>
        <td class="dm-note-col">${esc(r.note || "—")}</td>
        <td class="ctr">${statusBadgeHTML(st)}</td>
        <td class="ctr"><div class="dm-act-btns">${acts}</div></td>
      </tr>`;
    }).join("");
  }

  function findNormalizedByKey(key) {
    const list = normalizeStockInRecords();
    if (String(key).startsWith("legacy|")) {
      const id = key.slice(7);
      return list.find((x) => x._isLegacy && x.id === id) || null;
    }
    return list.find((x) => !x._isLegacy && x.id === key) || null;
  }

  function openDetailModal(receipt) {
    if (!receipt) return;
    const rows = (receipt.items || []).map((it, idx) => {
      const lotsInfo = Array.isArray(it.lots) && it.lots.length
        ? `<div class="muted" style="font-size:12px;margin-top:3px">Lô: ${it.lots.map((l) => `${esc(l.lotCode || "Lô")} (${fmtDateShort(l.expiryDate)}) × ${DB.roundQty(l.qty)} ${esc(it.baseUnit || it.unit || "")}`).join(" · ")}</div>`
        : "";
      const convInfo = (it.unitFactor && it.unitFactor !== 1)
        ? `<div class="muted" style="font-size:12px">Quy đổi: ${DB.roundQty(it.baseQty || 0)} ${esc(it.baseUnit || "")}</div>`
        : "";
      const noteInfo = it.note ? `<div class="muted" style="font-size:12px;margin-top:2px">Ghi chú: ${esc(it.note)}</div>` : "";
      return `<tr>
        <td class="ctr">${idx + 1}</td>
        <td>${esc(it.code || "—")}</td>
        <td><b>${esc(it.name || "")}</b>${lotsInfo}${noteInfo}</td>
        <td>${esc(it.unit || "")}</td>
        <td class="num dm-num">${DB.roundQty(it.qty || 0).toLocaleString("vi-VN")}${convInfo}</td>
        <td class="num dm-num">${fmt(it.unitCost || 0)}</td>
        <td class="num dm-num"><b>${fmt(it.totalValue || 0)}đ</b></td>
      </tr>`;
    }).join("");

    const cancelMeta = receipt.status === "cancelled"
      ? `<p class="muted" style="margin:6px 0 0;color:var(--red)">Đã hủy bởi <b>${esc(receipt.cancelledByName || "Quản trị")}</b> lúc ${esc(fmtDateTime(receipt.cancelledAt))} (đã trừ hoàn tồn kho).</p>`
      : "";

    const card = openModal(`
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <h3 style="margin:0">${icon("package-plus", 18, "ico-blue")} Chi tiết phiếu nhập ${esc(receipt.code || "")}</h3>
        ${statusBadgeHTML(receipt.status)}
      </div>
      <div class="muted" style="margin:8px 0 10px;font-size:13.5px">
        Nhà cung cấp: <b>${esc(receipt.supplierName || "-")}</b> · Người tạo: <b>${esc(receipt.createdByName || "—")}</b> · Thời gian: ${esc(fmtDateTime(receipt.createdAt || receipt.date))}
        ${receipt.note ? `<br>Ghi chú: <b>${esc(receipt.note)}</b>` : ""}
        ${cancelMeta}
      </div>
      <div style="max-height:52vh;overflow:auto;border:1px solid var(--line);border-radius:10px">
        <table class="tbl" style="min-width:580px">
          <thead><tr><th class="ctr">STT</th><th>Mã hàng</th><th>Tên hàng</th><th>ĐVT</th><th class="num">Số lượng</th><th class="num">Đơn giá</th><th class="num">Thành tiền</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:20px;margin-top:12px;font-size:14.5px">
        <span>Tổng SL: <b class="dm-num">${DB.roundQty(receipt.totalQty || 0).toLocaleString("vi-VN")}</b></span>
        <span>Tổng tiền nhập: <b class="dm-num" style="color:var(--brand)">${fmt(Math.round(Number(receipt.totalValue) || 0))}đ</b></span>
      </div>
      <div class="modal-actions">
        ${receipt.status === "completed" && canCancelStockIn() ? `<button type="button" class="btn btn-danger" id="siModalCancelBtn">Hủy phiếu &amp; hoàn kho</button>` : ""}
        <button type="button" class="btn btn-primary" id="siModalCloseBtn">Đóng</button>
      </div>
    `, "xl");

    $("#siModalCloseBtn", card).onclick = () => closeModal();
    const cBtn = $("#siModalCancelBtn", card);
    if (cBtn) {
      cBtn.onclick = async () => {
        closeModal();
        await cancelCompletedStockIn(receipt);
      };
    }
  }

  // ==================== MÀN HÌNH 2: TẠO / SỬA PHIẾU NHẬP ====================
  function switchPane(mode) {
    siMode = mode;
    const listPane = $("#siListPane");
    const editPane = $("#siEditorPane");
    if (listPane) listPane.hidden = mode !== "list";
    if (editPane) editPane.hidden = mode !== "editor";
    if (mode === "list") renderList();
    else renderEditor();
    window.scrollTo({ top: 0 });
  }

  function openNewReceipt() {
    if (!canStockIn()) { notify("Tài khoản này không có quyền nhập hàng."); return; }
    const me = Auth.me();
    siDraft = {
      id: null,
      code: nextStockInCode(),
      date: todayStr(),
      createdAt: new Date().toISOString(),
      createdById: me ? me.id : "",
      createdByName: me ? (me.name || me.username || "Nhân viên") : "Nhân viên",
      supplierId: "",
      supplierName: "",
      status: "draft",
      note: "",
      items: [],
    };
    switchPane("editor");
    setTimeout(() => { const inp = $("#siProdSearch"); if (inp) inp.focus(); }, 60);
  }

  function openEditReceipt(id) {
    const r = (DB.get().stockIns || []).find((x) => x.id === id && Array.isArray(x.items));
    if (!r) { notify("Không tìm thấy phiếu nhập tạm."); return; }
    if (r.status !== "draft") { openDetailModal(r); return; }
    siDraft = JSON.parse(JSON.stringify(r));
    siDraft.items = (siDraft.items || []).map((it) => {
      const prod = (DB.get().products || []).find((p) => p.id === it.productId);
      return recalcLine(it, prod);
    });
    switchPane("editor");
  }

  function makeDefaultLotEntry(prod, existingLots) {
    return {
      mode: "new",
      lotId: "",
      lotCode: suggestNextLotName(prod, existingLots),
      expiryDate: "",
      qty: 1,
    };
  }

  function addProductToDraft(prod, initialStockIn) {
    if (!siDraft || !prod) return;
    if (prod.isBundle) { notify("Không nhập trực tiếp giỏ quà/combo. Hãy nhập từng mặt hàng thành phần."); return; }
    DB.ensureLots(prod);

    const exIdx = siDraft.items.findIndex((it) => it.productId === prod.id);
    if (exIdx >= 0) {
      const ex = siDraft.items[exIdx];
      if (!ex.useLots) {
        const step = isDecimalUnit(ex.unit) ? 0.5 : 1;
        ex.qty = DB.roundQty((parseFloat(ex.qty) || 0) + step);
        recalcLine(ex, prod);
        renderEditorLines();
        renderEditorTotals();
      } else {
        notify(`"${prod.name}" đã có trong phiếu. Bấm "+ Thêm lô" ở dòng bên dưới để nhập thêm lô khác.`);
      }
      return;
    }

    const init = initialStockIn || null;
    const managed = init ? !!(init.hasHSD || (Array.isArray(init.lots) && init.lots.length)) : hasManagedLots(prod);
    let lots = [];
    if (managed) {
      if (init && Array.isArray(init.lots) && init.lots.length) {
        lots = init.lots.map((l, i) => ({
          mode: "new",
          lotId: "",
          lotCode: String(l.code || "").trim() || ("Lô " + (i + 1)),
          expiryDate: l.expiryDate || "",
          qty: DB.roundQty(parseFloat(l.qty) > 0 ? parseFloat(l.qty) : 1),
        }));
      } else {
        const defLot = makeDefaultLotEntry(prod, []);
        if (init && init.qty > 0) defLot.qty = DB.roundQty(init.qty);
        lots = [defLot];
      }
    }
    const initQty = (init && init.qty > 0) ? DB.roundQty(init.qty) : 1;
    const line = {
      productId: prod.id,
      code: prod.code || "",
      name: prod.name || "",
      unit: prod.unit || "Cái",
      baseUnit: prod.unit || "Cái",
      unitFactor: 1,
      qty: initQty,
      baseQty: initQty,
      unitCost: Math.round(Number(prod.costPrice) || 0),
      baseUnitCost: Number(prod.costPrice) || 0,
      totalValue: 0,
      note: "",
      useLots: managed,
      lots,
    };
    recalcLine(line, prod);
    // Đưa mặt hàng vừa thêm lên đầu danh sách để nhập nhanh ngay.
    siDraft.items.unshift(line);
    renderEditorLines();
    renderEditorTotals();
  }

  function renderEditor() {
    if (!siDraft) return;
    const titleEl = $("#siEditorTitle");
    if (titleEl) titleEl.textContent = siDraft.id ? `Sửa phiếu nhập ${siDraft.code}` : "Tạo phiếu nhập hàng";
    const metaCreator = $("#siMetaCreator");
    if (metaCreator) metaCreator.textContent = siDraft.createdByName || "—";
    const metaTime = $("#siMetaTime");
    if (metaTime) metaTime.textContent = fmtDateTime(siDraft.createdAt);
    const metaCode = $("#siMetaCode");
    if (metaCode) metaCode.textContent = siDraft.code || "—";
    const metaStatus = $("#siMetaStatus");
    if (metaStatus) metaStatus.innerHTML = statusBadgeHTML(siDraft.status || "draft");
    const noteEl = $("#siVoucherNote");
    if (noteEl && noteEl.value !== (siDraft.note || "")) noteEl.value = siDraft.note || "";

    syncSupplierInput();
    renderEditorLines();
    renderEditorTotals();
  }

  function renderEditorTotals() {
    if (!siDraft) return;
    const totalItems = siDraft.items.length;
    const totalQty = DB.roundQty(siDraft.items.reduce((s, it) => s + (parseFloat(it.qty) || 0), 0));
    const totalVal = Math.round(siDraft.items.reduce((s, it) => s + (Number(it.totalValue) || 0), 0));
    const itemsEl = $("#siTotalItems");
    if (itemsEl) itemsEl.textContent = String(totalItems);
    const qtyEl = $("#siTotalQty");
    if (qtyEl) qtyEl.textContent = totalQty.toLocaleString("vi-VN");
    const valEl = $("#siTotalVal");
    if (valEl) valEl.textContent = fmt(totalVal) + "đ";
  }

  function renderEditorLines() {
    const tbody = $("#siLinesBody");
    const emptyEl = $("#siLinesEmpty");
    if (!tbody || !siDraft) return;

    if (!siDraft.items.length) {
      tbody.innerHTML = "";
      if (emptyEl) emptyEl.hidden = false;
      return;
    }
    if (emptyEl) emptyEl.hidden = true;

    const products = DB.get().products || [];
    tbody.innerHTML = siDraft.items.map((line, idx) => {
      const prod = products.find((p) => p.id === line.productId);
      if (prod) DB.ensureLots(prod);
      recalcLine(line, prod);

      const unitOpts = getUnitOptions(prod || { unit: line.baseUnit || line.unit });
      const unitCell = unitOpts.length > 1
        ? `<select class="dm-unit-select si-unit-select" data-idx="${idx}">${unitOpts.map((u) => `<option value="${esc(u.name)}" data-factor="${u.factor}" ${u.name === line.unit ? "selected" : ""}>${esc(u.name)}</option>`).join("")}</select>`
        : `<span>${esc(line.unit || "")}</span>`;

      const stockText = prod ? `Tồn hiện tại: ${DB.roundQty(prod.stock || 0)} ${esc(prod.unit || "")}` : "Không tìm thấy SP";
      const convHint = line.unitFactor !== 1
        ? `<div class="si-conv-hint" data-conv-idx="${idx}">= ${DB.roundQty(line.baseQty).toLocaleString("vi-VN")} ${esc(line.baseUnit)}</div>`
        : `<div class="si-conv-hint" data-conv-idx="${idx}" hidden></div>`;

      const qtyReadonly = line.useLots ? "readonly" : "";
      const qtyCls = `dm-qty-input si-line-qty${line.useLots ? " is-readonly" : ""}`;
      const hsdBtnLabel = line.useLots ? "Ẩn lô/HSD" : "+ HSD";

      let lotsRowHtml = "";
      if (line.useLots) {
        const prodHsdLots = ((prod && prod.lots) || []).filter((l) => !!l.expiryDate);
        const lotRowsHtml = (line.lots || []).map((l, lIdx) => {
          const selVal = l.mode === "new" ? "__new__" : (l.lotId || "");
          const existingLot = l.mode !== "new" ? prodHsdLots.find((x) => x.id === l.lotId) : null;
          const extraInputs = l.mode === "new"
            ? `<input type="text" class="si-lot-code" data-idx="${idx}" data-lidx="${lIdx}" placeholder="Tên lô (VD: Lô 2)" value="${esc(l.lotCode || "")}">
               <input type="date" class="si-lot-exp" data-idx="${idx}" data-lidx="${lIdx}" value="${esc(l.expiryDate || "")}" aria-label="Hạn sử dụng">`
            : (existingLot ? `<span class="si-lot-exp-tag">HSD ${fmtDateShort(existingLot.expiryDate)} · Tồn ${DB.roundQty(existingLot.qty)}</span>` : "");

          return `<div class="si-lot-item">
            <select class="si-lot-select" data-idx="${idx}" data-lidx="${lIdx}" aria-label="Chọn lô nhập">
              <option value="">— Chọn lô —</option>
              ${prodHsdLots.map((pl) => `<option value="${esc(pl.id)}" ${selVal === pl.id ? "selected" : ""}>${esc(pl.code || "Lô")} · HSD ${fmtDateShort(pl.expiryDate)} · Tồn ${DB.roundQty(pl.qty)}</option>`).join("")}
              <option value="__new__" ${selVal === "__new__" ? "selected" : ""}>+ Tạo lô mới</option>
            </select>
            ${extraInputs}
            <span class="si-lot-qty-wrap">
              <span>SL (${esc(line.baseUnit)}):</span>
              <input type="number" class="si-lot-qty" data-idx="${idx}" data-lidx="${lIdx}" min="0" step="${qtyStepFor(line.baseUnit)}" value="${l.qty}">
            </span>
            ${(line.lots || []).length > 1 ? `<button type="button" class="dm-del-btn si-lot-del" data-idx="${idx}" data-lidx="${lIdx}" title="Xóa dòng lô">${icon("x", 14)}</button>` : ""}
          </div>`;
        }).join("");

        lotsRowHtml = `<tr class="dm-lot-row" data-idx="${idx}">
          <td colspan="2"></td>
          <td colspan="6">
            <div class="si-lots-wrap">
              ${lotRowsHtml}
              <button type="button" class="si-lot-add-btn" data-idx="${idx}">${icon("plus", 13)} Thêm lô</button>
            </div>
          </td>
        </tr>`;
      }

      return `<tr data-idx="${idx}">
        <td class="dm-col-del"><button type="button" class="dm-del-btn" data-si-del="${idx}" title="Xóa dòng">${icon("trash-2", 15)}</button></td>
        <td class="dm-col-stt dm-num">${idx + 1}</td>
        <td class="dm-col-code dm-num">${esc(line.code || "")}</td>
        <td class="dm-col-name">
          <div class="dm-item-name">${esc(line.name || "")}</div>
          <div class="si-name-meta">
            <span class="muted" style="font-size:12px">${stockText}</span>
            <button type="button" class="si-hsd-toggle${line.useLots ? " is-on" : ""}" data-idx="${idx}">${hsdBtnLabel}</button>
          </div>
        </td>
        <td class="dm-col-unit">${unitCell}</td>
        <td class="num dm-col-qty">
          <input type="number" class="${qtyCls}" data-idx="${idx}" min="0" step="${qtyStepFor(line.unit)}" value="${line.qty}" ${qtyReadonly}>
          ${convHint}
        </td>
        <td class="num si-col-price">
          <input type="text" inputmode="numeric" class="si-price-input" data-idx="${idx}" value="${fmt(line.unitCost || 0)}">
        </td>
        <td class="num dm-col-val dm-num" data-si-val="${idx}">${fmt(line.totalValue || 0)}đ</td>
      </tr>${lotsRowHtml}`;
    }).join("");
  }

  // ==================== NHÀ CUNG CẤP (COMBOBOX + THÊM NHANH) ====================
  function syncSupplierInput() {
    const inp = $("#siSupSearch");
    const clr = $("#siSupClearBtn");
    if (!siDraft || !inp) return;
    inp.value = siDraft.supplierName || "";
    if (clr) clr.hidden = !siDraft.supplierName;
  }

  function hideSupDropdown() {
    const box = $("#siSupDropdown");
    if (box) box.hidden = true;
  }

  function renderSupDropdown(query) {
    const box = $("#siSupDropdown");
    if (!box) return;
    const list = (DB.get().suppliers || []).slice().sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "vi"));
    const q = String(query || "").trim();
    const hits = q ? list.filter((s) => matchKeywords([s.name, s.phone], q)) : list;

    if (!hits.length) {
      box.innerHTML = `<div class="dm-suggest-empty">${q ? `Chưa có NCC "${esc(q)}". Bấm nút + bên cạnh để thêm nhanh.` : "Chưa có nhà cung cấp nào. Bấm nút + để thêm nhanh."}</div>`;
      box.hidden = false;
      return;
    }

    box.innerHTML = hits.slice(0, 20).map((s) => `
      <button type="button" class="dm-suggest-item" data-sup-id="${esc(s.id)}">
        <div>
          <div class="dm-suggest-name">${esc(s.name)}</div>
          ${s.phone ? `<div class="dm-suggest-sub">${esc(s.phone)}</div>` : ""}
        </div>
      </button>
    `).join("");
    box.hidden = false;
  }

  function openQuickSupplierModal() {
    const presetName = ($("#siSupSearch") && $("#siSupSearch").value.trim()) || "";
    const card = openModal(`
      <h3>${icon("plus", 18, "ico-blue")} Thêm nhanh nhà cung cấp</h3>
      <form id="siQuickSupForm" novalidate style="display:flex;flex-direction:column;gap:10px;margin-top:8px">
        <label>Tên nhà cung cấp *
          <input id="siNewSupName" type="text" required placeholder="VD: Vựa trái cây Đà Lạt" value="${esc(presetName)}" autocomplete="off">
        </label>
        <label>Số điện thoại (tùy chọn)
          <input id="siNewSupPhone" type="tel" placeholder="VD: 0905 123 456" autocomplete="off">
        </label>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="siNewSupCancel">Hủy</button>
          <button type="submit" class="btn btn-primary" id="siNewSupSave">Lưu nhà cung cấp</button>
        </div>
      </form>
    `);
    $("#siNewSupCancel", card).onclick = () => closeModal();
    setTimeout(() => { const el = $("#siNewSupName", card); if (el) el.focus(); }, 40);
    $("#siQuickSupForm", card).onsubmit = async (e) => {
      e.preventDefault();
      const name = ($("#siNewSupName", card).value || "").trim();
      const phone = ($("#siNewSupPhone", card).value || "").trim();
      if (!name) { notify("Vui lòng nhập tên nhà cung cấp."); return; }
      const saveBtn = $("#siNewSupSave", card);
      saveBtn.disabled = true;
      try {
        const sup = { id: DB.uid("ncc"), name, phone, createdAt: new Date().toISOString() };
        await DB.put("suppliers", sup);
        if (siDraft) {
          siDraft.supplierId = sup.id;
          siDraft.supplierName = sup.name;
          syncSupplierInput();
        }
        closeModal();
        notify(`Đã thêm nhà cung cấp "${sup.name}".`);
      } catch (err) {
        saveBtn.disabled = false;
        notify("Lưu nhà cung cấp chưa xong: " + (err && err.message ? err.message : "kiểm tra mạng."));
      }
    };
  }

  // ==================== DROPDOWN TÌM HÀNG ====================
  function hideProdSuggest() {
    const box = $("#siProdSuggest");
    if (box) box.hidden = true;
    siSuggestItems = [];
    siSuggestIdx = -1;
  }

  function renderProdSuggest(query) {
    const box = $("#siProdSuggest");
    if (!box) return;
    const q = String(query || "").trim();
    if (!q) { hideProdSuggest(); return; }

    const products = (DB.get().products || []).filter((p) => !p.isBundle);
    const matches = products
      .filter((p) => matchKeywords([p.name, p.code, ...((p.lots || []).map((l) => l.code))], q))
      .slice(0, 15);

    siSuggestItems = matches;
    siSuggestIdx = matches.length ? 0 : -1;

    if (!matches.length) {
      box.innerHTML = `<div class="dm-suggest-empty">Không tìm thấy mặt hàng nào khớp "${esc(q)}". Bấm "+ Tạo mới" để thêm nhanh.</div>`;
      box.hidden = false;
      return;
    }

    box.innerHTML = matches.map((p, i) => `
      <button type="button" class="dm-suggest-item${i === 0 ? " is-active" : ""}" data-sidx="${i}">
        <div>
          <div class="dm-suggest-name">${esc(p.name)}</div>
          <div class="dm-suggest-sub">${esc(p.code || "")} · ĐVT: ${esc(p.unit || "Cái")}${hasManagedLots(p) ? " · Quản lý lô/HSD" : ""}</div>
        </div>
        <div class="dm-suggest-right">
          <div>Tồn: <b>${DB.roundQty(p.stock || 0)}</b></div>
          <div class="muted">Vốn: ${fmt(p.costPrice || 0)}đ</div>
        </div>
      </button>
    `).join("");
    box.hidden = false;
  }

  function pickProdSuggest(idx) {
    const prod = siSuggestItems[idx];
    if (!prod) return;
    addProductToDraft(prod);
    const inp = $("#siProdSearch");
    if (inp) { inp.value = ""; inp.focus(); }
    hideProdSuggest();
  }

  // ==================== LƯU TẠM / HOÀN THÀNH / XÓA / HỦY ====================
  function buildPayload(status) {
    const me = Auth.me();
    const nowIso = new Date().toISOString();
    const products = DB.get().products || [];
    const items = siDraft.items.map((it) => {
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
        unitCost: Math.round(Number(it.unitCost) || 0),
        baseUnitCost: Number(it.baseUnitCost) || 0,
        totalValue: Math.round(Number(it.totalValue) || 0),
        note: String(it.note || "").trim(),
        useLots: !!it.useLots,
        lots: Array.isArray(it.lots) ? it.lots.map((l) => ({
          mode: l.mode === "new" ? "new" : "existing",
          lotId: l.lotId || "",
          lotCode: String(l.lotCode || "").trim(),
          expiryDate: l.expiryDate || null,
          qty: DB.roundQty(parseFloat(l.qty) || 0),
        })) : [],
        lotAdditions: Array.isArray(it.lotAdditions) ? it.lotAdditions : [],
      };
    });

    const totalQty = DB.roundQty(items.reduce((s, it) => s + it.qty, 0));
    const totalBaseQty = DB.roundQty(items.reduce((s, it) => s + it.baseQty, 0));
    const totalValue = Math.round(items.reduce((s, it) => s + it.totalValue, 0));

    return {
      id: siDraft.id || DB.uid("si"),
      code: siDraft.code || nextStockInCode(),
      date: siDraft.date || todayStr(),
      createdAt: siDraft.createdAt || nowIso,
      updatedAt: nowIso,
      createdById: siDraft.createdById || (me ? me.id : ""),
      createdByName: siDraft.createdByName || (me ? (me.name || me.username || "Nhân viên") : "Nhân viên"),
      supplierId: siDraft.supplierId || "",
      supplierName: String(siDraft.supplierName || "").trim(),
      status,
      note: String(($("#siVoucherNote") ? $("#siVoucherNote").value : siDraft.note) || "").trim(),
      items,
      totalQty,
      totalBaseQty,
      totalValue,
    };
  }

  async function saveDraft() {
    if (siSaving || !siDraft) return;
    if (!canStockIn()) { notify("Tài khoản này không có quyền nhập hàng."); return; }
    if (!siDraft.items.length) { notify("Vui lòng thêm ít nhất 1 mặt hàng trước khi lưu tạm."); return; }

    siSaving = true;
    const btn = $("#siSaveDraftBtn");
    const oldHtml = btn ? btn.innerHTML : "";
    if (btn) { btn.disabled = true; btn.innerHTML = `${icon("loader", 15, "ico-spin")} Đang lưu…`; }
    try {
      const payload = buildPayload("draft");
      await DB.put("stockIns", payload);
      siDraft.id = payload.id;
      notify(`Đã lưu tạm phiếu nhập ${payload.code} (chưa cộng tồn kho).`);
      switchPane("list");
    } catch (e) {
      console.error("Lỗi lưu tạm phiếu nhập:", e);
      notify("Lưu tạm chưa xong: " + (e && e.message ? e.message : "kiểm tra mạng rồi thử lại."));
    } finally {
      siSaving = false;
      if (btn) { btn.disabled = false; btn.innerHTML = oldHtml; }
    }
  }

  // Tính giá vốn bình quân theo đơn vị cơ bản:
  // newCost = Math.round((oldStock * oldCost + baseQty * baseUnitCost) / (oldStock + baseQty))
  function calcWeightedAvgCost(oldStock, oldCost, addBaseQty, addTotalValue) {
    const safeOldStock = Math.max(0, DB.roundQty(oldStock || 0));
    const safeOldCost = Math.max(0, Number(oldCost) || 0);
    if (addBaseQty <= 0) return Math.round(safeOldCost);
    if (safeOldStock > 0 && safeOldCost > 0) {
      return Math.round((safeOldStock * safeOldCost + addTotalValue) / (safeOldStock + addBaseQty));
    }
    return Math.round(addTotalValue / addBaseQty);
  }

  async function completeReceipt() {
    if (siSaving || !siDraft) return;
    if (!canStockIn()) { notify("Tài khoản này không có quyền nhập hàng."); return; }
    if (!siDraft.items.length) { notify("Vui lòng thêm ít nhất 1 mặt hàng cần nhập."); return; }

    const curProds = DB.get().products || [];
    for (const line of siDraft.items) {
      const p = curProds.find((x) => x.id === line.productId);
      recalcLine(line, p);
      const err = validateLine(line, p);
      if (err) {
        notify(`"${line.name}": ${err}`);
        return;
      }
    }

    const preview = buildPayload("completed");
    if (!confirm(`Xác nhận HOÀN THÀNH phiếu nhập ${preview.code}?\n\n• Nhà cung cấp: ${preview.supplierName || "(Chưa chọn)"}\n• Số mặt hàng: ${preview.items.length}\n• Tổng SL: ${preview.totalQty}\n• Tổng tiền nhập: ${fmt(preview.totalValue)}đ\n\nHệ thống sẽ cộng tồn kho, cập nhật lô/HSD và tính lại giá vốn bình quân.`)) {
      return;
    }

    siSaving = true;
    const btn = $("#siCompleteBtn");
    const draftBtn = $("#siSaveDraftBtn");
    const oldHtml = btn ? btn.innerHTML : "";
    if (btn) { btn.disabled = true; btn.innerHTML = `${icon("loader", 15, "ico-spin")} Đang nhập kho…`; }
    if (draftBtn) draftBtn.disabled = true;

    try {
      // 1. Đọc lại tồn kho & lô mới nhất của toàn bộ sản phẩm trong phiếu từ Firestore.
      const uniquePids = [...new Set(preview.items.map((it) => it.productId))];
      const freshMap = new Map();
      for (const pid of uniquePids) {
        const fresh = await DB.getDoc("products", pid);
        if (!fresh) throw new Error(`Sản phẩm (ID: ${pid}) không còn tồn tại trên hệ thống.`);
        DB.ensureLots(fresh);
        freshMap.set(pid, JSON.parse(JSON.stringify(fresh)));
      }

      // 2. Cộng tồn kho, cộng/tạo lô và tính giá vốn bình quân trên bản clone.
      for (const it of preview.items) {
        const prod = freshMap.get(it.productId);
        const oldStock = Math.max(0, DB.roundQty(prod.stock || 0));
        const oldCost = Number(prod.costPrice) || 0;
        const additions = [];

        if (it.useLots && it.lots.length) {
          if (!Array.isArray(prod.lots)) prod.lots = [];
          // Bảo toàn tồn cũ không HSD vào 1 lô riêng nếu sản phẩm trước đó chưa quản lý lô.
          if (!prod.lots.length && oldStock > 0) {
            prod.lots.push({ id: DB.uid("lo"), code: "Lô cũ", expiryDate: null, qty: oldStock });
          }
          for (const l of it.lots) {
            const q = DB.roundQty(parseFloat(l.qty) || 0);
            if (q <= 0) continue;
            if (l.mode === "existing" && l.lotId) {
              const target = prod.lots.find((x) => x.id === l.lotId);
              if (target) {
                target.qty = DB.roundQty((parseFloat(target.qty) || 0) + q);
                additions.push({ lotId: target.id, lotCode: target.code || "", expiryDate: target.expiryDate || null, qty: q });
                continue;
              }
            }
            // Tạo lô mới (hoặc cộng dồn nếu trùng đúng tên lô + HSD đã có).
            const codeClean = String(l.lotCode || "").trim() || suggestNextLotName(prod, []);
            const dup = prod.lots.find((x) =>
              String(x.code || "").trim().toLowerCase() === codeClean.toLowerCase() &&
              String(x.expiryDate || "") === String(l.expiryDate || "")
            );
            if (dup) {
              dup.qty = DB.roundQty((parseFloat(dup.qty) || 0) + q);
              additions.push({ lotId: dup.id, lotCode: dup.code || "", expiryDate: dup.expiryDate || null, qty: q });
            } else {
              const newLot = { id: DB.uid("lo"), code: codeClean, expiryDate: l.expiryDate || null, qty: q };
              prod.lots.push(newLot);
              additions.push({ lotId: newLot.id, lotCode: newLot.code, expiryDate: newLot.expiryDate, qty: q });
            }
          }
          DB.recalcStock(prod);
        } else if (Array.isArray(prod.lots) && prod.lots.length) {
          // Sản phẩm đã có mảng lots nhưng lần này nhập thường (không HSD): cộng vào lô không HSD.
          let open = prod.lots.find((x) => !x.expiryDate);
          if (!open) {
            open = { id: DB.uid("lo"), code: suggestNextLotName(prod, []), expiryDate: null, qty: 0 };
            prod.lots.push(open);
          }
          open.qty = DB.roundQty((parseFloat(open.qty) || 0) + it.baseQty);
          DB.recalcStock(prod);
          additions.push({ lotId: open.id, lotCode: open.code, expiryDate: null, qty: it.baseQty });
        } else {
          prod.stock = DB.roundQty(oldStock + it.baseQty);
        }

        // Cập nhật giá vốn bình quân theo đơn vị cơ bản (chỉ cập nhật khi có đơn giá > 0 hoặc giá vốn cũ = 0).
        if (it.totalValue > 0 || oldCost === 0) {
          prod.costPrice = calcWeightedAvgCost(oldStock, oldCost, it.baseQty, it.totalValue);
        }
        it.lotAdditions = additions;
      }

      // 3. Ghi sản phẩm trước, sau đó ghi phiếu ở trạng thái completed.
      for (const prod of freshMap.values()) {
        await DB.put("products", prod);
      }
      const me = Auth.me();
      preview.completedAt = new Date().toISOString();
      preview.completedById = me ? me.id : "";
      preview.completedByName = me ? (me.name || me.username || "Nhân viên") : "Nhân viên";
      await DB.put("stockIns", preview);

      DB.logActivity(
        `Nhập hàng ${preview.code}${preview.supplierName ? " (" + preview.supplierName + ")" : ""}: ${preview.items.length} món`,
        preview.totalValue,
        "package-plus"
      );

      notify(`Đã hoàn thành phiếu nhập ${preview.code} — ${fmt(preview.totalValue)}đ.`);
      siDraft = null;
      switchPane("list");
    } catch (e) {
      console.error("Lỗi hoàn thành phiếu nhập:", e);
      notify("Chưa thể hoàn thành phiếu: " + (e && e.message ? e.message : "kiểm tra mạng rồi thử lại."));
    } finally {
      siSaving = false;
      if (btn) { btn.disabled = false; btn.innerHTML = oldHtml; }
      if (draftBtn) draftBtn.disabled = false;
    }
  }

  async function deleteDraftReceipt(id) {
    const r = (DB.get().stockIns || []).find((x) => x.id === id && Array.isArray(x.items));
    if (!r || r.status !== "draft") return;
    if (!confirm(`Xóa phiếu tạm ${r.code}? Phiếu tạm chưa cộng tồn kho.`)) return;
    try {
      await DB.remove("stockIns", id);
      notify(`Đã xóa phiếu tạm ${r.code}.`);
      renderList();
    } catch (e) {
      notify("Xóa phiếu tạm chưa được: " + (e && e.message ? e.message : "kiểm tra mạng."));
    }
  }

  async function cancelCompletedStockIn(receipt) {
    if (!canCancelStockIn()) {
      notify("Chỉ Quản trị viên mới được hủy phiếu nhập đã hoàn thành.");
      return;
    }
    if (!receipt || receipt.status !== "completed") return;
    if (!confirm(`Xác nhận HỦY phiếu nhập ${receipt.code}?\n\nHệ thống sẽ tự động trừ hoàn lại tồn kho và tồn từng lô đã cộng từ phiếu này.`)) {
      return;
    }

    try {
      const uniquePids = [...new Set((receipt.items || []).map((it) => it.productId).filter(Boolean))];
      const freshMap = new Map();
      for (const pid of uniquePids) {
        const fresh = await DB.getDoc("products", pid);
        if (!fresh) continue;
        DB.ensureLots(fresh);
        freshMap.set(pid, JSON.parse(JSON.stringify(fresh)));
      }

      // Kiểm tra an toàn tránh âm tồn bất thường trước khi ghi.
      const shortWarnings = [];
      for (const it of (receipt.items || [])) {
        const prod = freshMap.get(it.productId);
        if (!prod) continue;
        const need = DB.roundQty(it.baseQty || it.qty || 0);
        const curStock = DB.roundQty(prod.stock || 0);
        if (curStock + 1e-6 < need) {
          shortWarnings.push(`• ${it.name}: cần trừ ${need}, tồn hiện tại chỉ còn ${curStock}`);
        }
      }
      if (shortWarnings.length) {
        const ok = confirm(`Cảnh báo: Một số mặt hàng đã bán/xuất bớt sau khi nhập:\n${shortWarnings.join("\n")}\n\nNếu tiếp tục hủy, tồn kho các món thiếu sẽ được đưa về 0 (không để âm). Bạn vẫn muốn hủy phiếu ${receipt.code}?`);
        if (!ok) return;
      }

      // Trừ hoàn kho chính xác từng lô (ép tối thiểu về 0, không để âm).
      for (const it of (receipt.items || [])) {
        const prod = freshMap.get(it.productId);
        if (!prod) continue;
        const adds = Array.isArray(it.lotAdditions) && it.lotAdditions.length ? it.lotAdditions : [];

        if (adds.length && Array.isArray(prod.lots) && prod.lots.length) {
          adds.forEach((a) => {
            const q = DB.roundQty(parseFloat(a.qty) || 0);
            if (q <= 0) return;
            const lot = prod.lots.find((x) => x.id === a.lotId)
              || prod.lots.find((x) => a.lotCode && String(x.code || "").toLowerCase() === String(a.lotCode).toLowerCase());
            if (lot) lot.qty = Math.max(0, DB.roundQty((parseFloat(lot.qty) || 0) - q));
          });
          DB.recalcStock(prod);
        } else if (Array.isArray(prod.lots) && prod.lots.length) {
          const lotCode = (it.lots && it.lots[0] && it.lots[0].lotCode) || "";
          const need = DB.roundQty(it.baseQty || it.qty || 0);
          const matchLot = lotCode ? prod.lots.find((x) => String(x.code || "").toLowerCase() === String(lotCode).toLowerCase()) : null;
          if (matchLot) {
            matchLot.qty = Math.max(0, DB.roundQty((parseFloat(matchLot.qty) || 0) - need));
            DB.recalcStock(prod);
          } else {
            DB.deductFromLots(prod, Math.min(need, Math.max(0, prod.stock || 0)));
          }
        } else {
          prod.stock = Math.max(0, DB.roundQty((prod.stock || 0) - DB.roundQty(it.baseQty || it.qty || 0)));
        }
      }

      for (const prod of freshMap.values()) {
        await DB.put("products", prod);
      }

      const me = Auth.me();
      const cancelInfo = {
        status: "cancelled",
        cancelledAt: new Date().toISOString(),
        cancelledById: me ? me.id : "",
        cancelledByName: me ? (me.name || me.username || "Quản trị") : "Quản trị",
      };

      if (receipt._isLegacy && Array.isArray(receipt._legacyDocs)) {
        for (const oldDoc of receipt._legacyDocs) {
          await DB.put("stockIns", { ...oldDoc, ...cancelInfo });
        }
      } else {
        const raw = (DB.get().stockIns || []).find((x) => x.id === receipt.id);
        if (raw) await DB.put("stockIns", { ...raw, ...cancelInfo });
      }

      DB.logActivity(`Hủy phiếu nhập ${receipt.code} (hoàn trừ tồn kho)`, receipt.totalValue || 0, "rotate-ccw");
      notify(`Đã hủy phiếu nhập ${receipt.code} và cập nhật lại tồn kho.`);
      renderList();
    } catch (e) {
      console.error("Lỗi hủy phiếu nhập:", e);
      notify("Hủy phiếu chưa thành công: " + (e && e.message ? e.message : "kiểm tra mạng rồi thử lại."));
    }
  }

  // ==================== GẮN SỰ KIỆN 1 LẦN ====================
  function wireOnce() {
    if (siWired) return;
    siWired = true;

    const backToProd = $("#siBackToProductsBtn");
    if (backToProd) backToProd.addEventListener("click", () => showView("products"));

    const createBtn = $("#siCreateBtn");
    if (createBtn) createBtn.addEventListener("click", openNewReceipt);
    const createBtnMob = $("#siCreateBtnMob");
    if (createBtnMob) createBtnMob.addEventListener("click", openNewReceipt);

    const refreshBtn = $("#siRefreshBtn");
    if (refreshBtn) refreshBtn.addEventListener("click", async () => {
      if (!DB.isFirebase()) { renderList(); return; }
      refreshBtn.disabled = true;
      try {
        await DB.reloadCollections(["stockIns", "products", "suppliers"]);
        renderList();
        notify("Đã làm mới danh sách phiếu nhập hàng.");
      } catch (e) {
        notify("Làm mới chưa được, kiểm tra mạng rồi thử lại.");
      } finally {
        refreshBtn.disabled = false;
      }
    });

    const loadOlderBtn = $("#siLoadOlderBtn");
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

    ["#siSearchList", "#siStatusFilter", "#siFromDate", "#siToDate"].forEach((sel) => {
      const el = $(sel);
      if (el) el.addEventListener(sel === "#siSearchList" ? "input" : "change", renderList);
    });

    const timeSel = $("#siTimeFilter");
    if (timeSel) timeSel.addEventListener("change", () => {
      const customBox = $("#siCustomDates");
      if (customBox) customBox.hidden = timeSel.value !== "custom";
      if (timeSel.value === "custom") {
        const fromEl = $("#siFromDate");
        const toEl = $("#siToDate");
        if (fromEl && !fromEl.value) fromEl.value = todayStr();
        if (toEl && !toEl.value) toEl.value = todayStr();
      }
      renderList();
    });

    const listTbl = $("#siListTable");
    if (listTbl) listTbl.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-si-act]");
      if (!btn) return;
      const act = btn.dataset.siAct;
      const key = btn.dataset.id;
      if (act === "edit") openEditReceipt(key);
      else if (act === "delete") deleteDraftReceipt(key);
      else if (act === "view") openDetailModal(findNormalizedByKey(key));
      else if (act === "cancel") cancelCompletedStockIn(findNormalizedByKey(key));
    });

    const backBtn = $("#siEditorBackBtn");
    if (backBtn) backBtn.addEventListener("click", () => {
      if (siDraft && siDraft.items.length && !confirm("Quay lại danh sách? Các thay đổi chưa lưu sẽ bị bỏ qua.")) return;
      siDraft = null;
      switchPane("list");
    });

    // Tìm hàng + mũi tên + Enter
    const searchInp = $("#siProdSearch");
    if (searchInp) {
      searchInp.addEventListener("input", () => renderProdSuggest(searchInp.value));
      searchInp.addEventListener("focus", () => { if (searchInp.value.trim()) renderProdSuggest(searchInp.value); });
      searchInp.addEventListener("keydown", (e) => {
        if (!siSuggestItems.length) return;
        if (e.key === "ArrowDown") {
          e.preventDefault();
          siSuggestIdx = (siSuggestIdx + 1) % siSuggestItems.length;
          $$("#siProdSuggest .dm-suggest-item").forEach((el, i) => el.classList.toggle("is-active", i === siSuggestIdx));
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          siSuggestIdx = (siSuggestIdx - 1 + siSuggestItems.length) % siSuggestItems.length;
          $$("#siProdSuggest .dm-suggest-item").forEach((el, i) => el.classList.toggle("is-active", i === siSuggestIdx));
        } else if (e.key === "Enter") {
          e.preventDefault();
          pickProdSuggest(siSuggestIdx >= 0 ? siSuggestIdx : 0);
        } else if (e.key === "Escape") {
          hideProdSuggest();
        }
      });
    }

    const suggestBox = $("#siProdSuggest");
    if (suggestBox) suggestBox.addEventListener("click", (e) => {
      const item = e.target.closest(".dm-suggest-item");
      if (!item) return;
      pickProdSuggest(parseInt(item.dataset.sidx, 10));
    });

    // Quét mã vạch
    const scanBtn = $("#siProdScanBtn");
    if (scanBtn) scanBtn.addEventListener("click", () => {
      if (typeof openScanModal !== "function") { notify("Trình quét mã vạch chưa sẵn sàng."); return; }
      openScanModal((code) => {
        const clean = String(code || "").trim().toLowerCase();
        const prod = (DB.get().products || []).find((p) => !p.isBundle && String(p.code || "").trim().toLowerCase() === clean);
        if (prod) {
          addProductToDraft(prod);
          notify(`Đã thêm ${prod.name}`);
        } else {
          if (searchInp) { searchInp.value = code; renderProdSuggest(code); searchInp.focus(); }
          notify(`Chưa có mã "${code}" trong kho — bấm "+ Tạo mới" để thêm nhanh.`);
        }
      }, "Đưa mã vạch mặt hàng cần nhập vào khung hình.");
    });

    // Nút + Tạo mới sản phẩm (không làm mất phiếu đang nhập)
    const quickCreateBtn = $("#siQuickCreateProdBtn");
    if (quickCreateBtn) quickCreateBtn.addEventListener("click", () => {
      const q = searchInp ? searchInp.value.trim() : "";
      const hasMatch = q && (DB.get().products || []).some((p) => !p.isBundle && matchKeywords([p.name, p.code], q));
      const prefillCode = q && !hasMatch ? q : "";
      hideProdSuggest();
      openProductForm(null, {
        code: prefillCode,
        fromStockIn: true,
        onSaved: (item, initialStockIn) => {
          if (item && !item.isBundle) {
            addProductToDraft(item, initialStockIn);
            if (searchInp) searchInp.value = "";
          }
        },
        onCancel: () => {},
      });
    });

    // Combobox Nhà cung cấp
    const supInp = $("#siSupSearch");
    if (supInp) {
      supInp.addEventListener("focus", () => renderSupDropdown(supInp.value));
      supInp.addEventListener("input", () => {
        if (siDraft) {
          siDraft.supplierId = "";
          siDraft.supplierName = supInp.value;
          const clr = $("#siSupClearBtn");
          if (clr) clr.hidden = !supInp.value;
        }
        renderSupDropdown(supInp.value);
      });
    }

    const supDrop = $("#siSupDropdown");
    if (supDrop) supDrop.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-sup-id]");
      if (!btn || !siDraft) return;
      const sup = (DB.get().suppliers || []).find((s) => s.id === btn.dataset.supId);
      if (!sup) return;
      siDraft.supplierId = sup.id;
      siDraft.supplierName = sup.name;
      syncSupplierInput();
      hideSupDropdown();
    });

    const supClr = $("#siSupClearBtn");
    if (supClr) supClr.addEventListener("click", () => {
      if (!siDraft) return;
      siDraft.supplierId = "";
      siDraft.supplierName = "";
      syncSupplierInput();
      if (supInp) supInp.focus();
    });

    const addSupBtn = $("#siAddSupBtn");
    if (addSupBtn) addSupBtn.addEventListener("click", openQuickSupplierModal);

    document.addEventListener("click", (e) => {
      if (!e.target.closest(".si-search-box")) hideProdSuggest();
      if (!e.target.closest(".si-sup-combo")) hideSupDropdown();
    });

    // Sự kiện bên trong bảng hàng nhập
    const linesBody = $("#siLinesBody");
    if (linesBody) {
      linesBody.addEventListener("click", (e) => {
        if (!siDraft) return;
        const delBtn = e.target.closest("[data-si-del]");
        if (delBtn) {
          siDraft.items.splice(parseInt(delBtn.dataset.siDel, 10), 1);
          renderEditorLines();
          renderEditorTotals();
          return;
        }
        const hsdBtn = e.target.closest(".si-hsd-toggle");
        if (hsdBtn) {
          const idx = parseInt(hsdBtn.dataset.idx, 10);
          const line = siDraft.items[idx];
          if (!line) return;
          const prod = (DB.get().products || []).find((p) => p.id === line.productId);
          line.useLots = !line.useLots;
          if (line.useLots && (!line.lots || !line.lots.length)) {
            line.lots = [makeDefaultLotEntry(prod, [])];
            line.lots[0].qty = line.baseQty > 0 ? line.baseQty : 1;
          }
          renderEditorLines();
          renderEditorTotals();
          return;
        }
        const addLotBtn = e.target.closest(".si-lot-add-btn");
        if (addLotBtn) {
          const idx = parseInt(addLotBtn.dataset.idx, 10);
          const line = siDraft.items[idx];
          if (!line) return;
          const prod = (DB.get().products || []).find((p) => p.id === line.productId);
          if (!Array.isArray(line.lots)) line.lots = [];
          line.lots.push(makeDefaultLotEntry(prod, line.lots));
          renderEditorLines();
          renderEditorTotals();
          return;
        }
        const delLotBtn = e.target.closest(".si-lot-del");
        if (delLotBtn) {
          const idx = parseInt(delLotBtn.dataset.idx, 10);
          const lidx = parseInt(delLotBtn.dataset.lidx, 10);
          const line = siDraft.items[idx];
          if (line && Array.isArray(line.lots) && line.lots.length > 1) {
            line.lots.splice(lidx, 1);
            renderEditorLines();
            renderEditorTotals();
          }
        }
      });

      linesBody.addEventListener("change", (e) => {
        if (!siDraft) return;
        // Đổi ĐVT quy đổi ngay trên dòng
        if (e.target.classList.contains("si-unit-select")) {
          const idx = parseInt(e.target.dataset.idx, 10);
          const line = siDraft.items[idx];
          const opt = e.target.selectedOptions[0];
          if (!line || !opt) return;
          const oldFactor = parseFloat(line.unitFactor) > 0 ? parseFloat(line.unitFactor) : 1;
          const newFactor = parseFloat(opt.dataset.factor) > 0 ? parseFloat(opt.dataset.factor) : 1;
          const prod = (DB.get().products || []).find((p) => p.id === line.productId);
          const baseCost = line.unitCost > 0 ? (line.unitCost / oldFactor) : (prod ? (Number(prod.costPrice) || 0) : 0);
          line.unit = opt.value;
          line.unitFactor = newFactor;
          line.unitCost = Math.round(baseCost * newFactor);
          recalcLine(line, prod);
          renderEditorLines();
          renderEditorTotals();
          return;
        }
        // Chọn lô có sẵn hoặc "+ Tạo lô mới"
        if (e.target.classList.contains("si-lot-select")) {
          const idx = parseInt(e.target.dataset.idx, 10);
          const lidx = parseInt(e.target.dataset.lidx, 10);
          const line = siDraft.items[idx];
          if (!line || !line.lots || !line.lots[lidx]) return;
          const prod = (DB.get().products || []).find((p) => p.id === line.productId);
          const val = e.target.value;
          const entry = line.lots[lidx];
          if (val === "__new__") {
            entry.mode = "new";
            entry.lotId = "";
            entry.lotCode = suggestNextLotName(prod, line.lots.filter((_, i) => i !== lidx));
            entry.expiryDate = "";
          } else if (val) {
            const found = ((prod && prod.lots) || []).find((x) => x.id === val);
            entry.mode = "existing";
            entry.lotId = val;
            entry.lotCode = found ? (found.code || "") : "";
            entry.expiryDate = found ? (found.expiryDate || null) : null;
          } else {
            entry.mode = "existing";
            entry.lotId = "";
            entry.lotCode = "";
            entry.expiryDate = null;
          }
          renderEditorLines();
          renderEditorTotals();
        }
      });

      linesBody.addEventListener("input", (e) => {
        if (!siDraft) return;
        const idx = parseInt(e.target.dataset.idx, 10);
        const line = siDraft.items[idx];
        if (!line) return;
        const prod = (DB.get().products || []).find((p) => p.id === line.productId);

        if (e.target.classList.contains("si-line-note")) {
          line.note = e.target.value;
          return;
        }
        if (e.target.classList.contains("si-line-qty") && !line.useLots) {
          const raw = parseFloat(e.target.value);
          line.qty = isNaN(raw) ? 0 : Math.max(0, raw);
          recalcLine(line, prod);
          const valCell = linesBody.querySelector(`[data-si-val="${idx}"]`);
          if (valCell) valCell.textContent = fmt(line.totalValue || 0) + "đ";
          const convEl = linesBody.querySelector(`[data-conv-idx="${idx}"]`);
          if (convEl && line.unitFactor !== 1) {
            convEl.hidden = false;
            convEl.textContent = `= ${DB.roundQty(line.baseQty).toLocaleString("vi-VN")} ${line.baseUnit}`;
          }
          renderEditorTotals();
          return;
        }
        if (e.target.classList.contains("si-price-input")) {
          fmtMoneyField(e.target);
          line.unitCost = Math.max(0, readMoneyField(e.target));
          recalcLine(line, prod);
          const valCell = linesBody.querySelector(`[data-si-val="${idx}"]`);
          if (valCell) valCell.textContent = fmt(line.totalValue || 0) + "đ";
          renderEditorTotals();
          return;
        }
        if (e.target.classList.contains("si-lot-code")) {
          const lidx = parseInt(e.target.dataset.lidx, 10);
          if (line.lots && line.lots[lidx]) line.lots[lidx].lotCode = e.target.value;
          return;
        }
        if (e.target.classList.contains("si-lot-exp")) {
          const lidx = parseInt(e.target.dataset.lidx, 10);
          if (line.lots && line.lots[lidx]) line.lots[lidx].expiryDate = e.target.value || "";
          return;
        }
        if (e.target.classList.contains("si-lot-qty")) {
          const lidx = parseInt(e.target.dataset.lidx, 10);
          if (!line.lots || !line.lots[lidx]) return;
          const raw = parseFloat(e.target.value);
          line.lots[lidx].qty = isNaN(raw) ? 0 : Math.max(0, raw);
          recalcLine(line, prod);
          const mainRow = linesBody.querySelector(`tr[data-idx="${idx}"]:not(.dm-lot-row)`);
          if (mainRow) {
            const qtyInp = mainRow.querySelector(".si-line-qty");
            if (qtyInp) qtyInp.value = line.qty;
            const valCell = mainRow.querySelector(`[data-si-val="${idx}"]`);
            if (valCell) valCell.textContent = fmt(line.totalValue || 0) + "đ";
            const convEl = mainRow.querySelector(`[data-conv-idx="${idx}"]`);
            if (convEl && line.unitFactor !== 1) {
              convEl.hidden = false;
              convEl.textContent = `= ${DB.roundQty(line.baseQty).toLocaleString("vi-VN")} ${line.baseUnit}`;
            }
          }
          renderEditorTotals();
        }
      });
    }

    const noteEl = $("#siVoucherNote");
    if (noteEl) noteEl.addEventListener("input", () => { if (siDraft) siDraft.note = noteEl.value; });

    const saveDraftBtn = $("#siSaveDraftBtn");
    if (saveDraftBtn) saveDraftBtn.addEventListener("click", saveDraft);

    const completeBtn = $("#siCompleteBtn");
    if (completeBtn) completeBtn.addEventListener("click", completeReceipt);
  }

  function renderStockIns() {
    wireOnce();
    if (!siDraft) switchPane("list");
    else switchPane(siMode);
  }

  window.renderStockIns = renderStockIns;
})();
