/* KOMATI Pos — Phân hệ Kiểm kho toàn màn hình (Danh sách lịch sử + Tạo/Sửa phiếu 2 cột).
 * Đồng bộ UX/UI với Nhập hàng (js/stockin.js) và Xuất hủy (js/damage.js).
 * Tương thích ngược 100% với toàn bộ phiếu stockChecks cũ đã lưu trên Firestore. */
(function () {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  let scWired = false;
  let scMode = "list";   // "list" | "editor"
  let scTab = "all";     // "all" | "match" | "diff"
  let scDraft = null;
  let scSaving = false;
  let scSuggestItems = [];
  let scSuggestIdx = -1;

  // Quyền cân bằng kho (Hoàn thành) & Hủy phiếu: chỉ Quản trị viên.
  function canApproveStockCheck() {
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

  // Chỉ coi là hàng quản lý lô/HSD thực sự khi có > 1 lô HOẶC có ít nhất 1 lô có ngày HSD.
  // Hàng không có HSD (kể cả có 1 lô mặc định không HSD) sẽ ẩn dòng lô con cho gọn.
  function hasManagedLots(p) {
    if (!p || !Array.isArray(p.lots) || !p.lots.length) return false;
    return p.lots.length > 1 || p.lots.some((l) => !!l.expiryDate);
  }

  function getActiveLots(p) {
    if (!p || !Array.isArray(p.lots)) return [];
    return p.lots
      .filter((l) => (parseFloat(l.qty) || 0) > 0)
      .slice()
      .sort((a, b) => String(a.expiryDate || "9999-99-99").localeCompare(String(b.expiryDate || "9999-99-99")));
  }

  function isDecimalUnit(unitName) {
    const u = String(unitName || "").trim().toLowerCase();
    return u === "kg" || u === "lít" || u === "lit" || u === "l" || u === "m" || u === "mét";
  }

  function qtyStepFor(unitName) {
    return isDecimalUnit(unitName) ? "0.001" : "1";
  }

  function fmtSignedQty(n) {
    const v = DB.roundQty(n || 0);
    if (v > 0) return "+" + v.toLocaleString("vi-VN");
    return v.toLocaleString("vi-VN");
  }

  function fmtSignedMoney(n) {
    const v = Math.round(Number(n) || 0);
    if (v > 0) return "+" + fmt(v) + "đ";
    if (v < 0) return "-" + fmt(Math.abs(v)) + "đ";
    return "0đ";
  }

  function diffClass(n) {
    const v = DB.roundQty(n || 0);
    if (v > 0) return "sc-diff-pos";
    if (v < 0) return "sc-diff-neg";
    return "sc-diff-zero";
  }

  function statusBadgeHTML(status) {
    if (status === "completed") return `<span class="dm-badge dm-badge-completed">Đã cân bằng</span>`;
    if (status === "cancelled") return `<span class="dm-badge dm-badge-cancelled">Đã hủy</span>`;
    return `<span class="dm-badge dm-badge-draft">Phiếu tạm</span>`;
  }

  // Sinh mã phiếu tự động dạng KK00001.
  function nextStockCheckCode() {
    const list = DB.get().stockChecks || [];
    let maxN = 0;
    const used = new Set();
    list.forEach((r) => {
      if (r && r.code) {
        used.add(String(r.code).toUpperCase());
        const m = String(r.code).match(/^KK(\d{1,5})$/i);
        if (m) maxN = Math.max(maxN, parseInt(m[1], 10) || 0);
      }
    });
    let n = maxN + 1;
    let code = "KK" + String(n).padStart(5, "0");
    while (used.has(code)) {
      n++;
      code = "KK" + String(n).padStart(5, "0");
    }
    return code;
  }

  // Chuẩn hóa cả phiếu kiểm kho mới lẫn phiếu cũ (bản modal trước đó) để hiển thị & hủy đồng nhất.
  function normalizeRecord(r) {
    const products = DB.get().products || [];
    const items = (r.items || []).map((it) => {
      const prod = products.find((p) => p.id === it.productId);
      const sys = DB.roundQty(it.systemStockBefore != null ? it.systemStockBefore : (it.systemQty || 0));
      const act = DB.roundQty(it.actualStock != null ? it.actualStock : (it.countedQty != null ? it.countedQty : sys));
      const diff = DB.roundQty(it.diffQty != null ? it.diffQty : (it.diff != null ? it.diff : (act - sys)));
      const cost = it.costPrice != null ? Number(it.costPrice) : (prod ? (Number(prod.costPrice) || 0) : 0);
      const diffVal = it.diffValue != null ? Math.round(Number(it.diffValue)) : Math.round(diff * cost);
      return {
        ...it,
        code: it.code || (prod ? prod.code : ""),
        costPrice: cost,
        systemStockBefore: sys,
        actualStock: act,
        diffQty: diff,
        diffValue: diffVal,
      };
    });

    let incQty = 0, incVal = 0, decQty = 0, decVal = 0, totalAct = 0;
    items.forEach((it) => {
      totalAct += it.actualStock;
      if (it.diffQty > 0) { incQty += it.diffQty; incVal += it.diffValue; }
      else if (it.diffQty < 0) { decQty += Math.abs(it.diffQty); decVal += Math.abs(it.diffValue); }
    });
    incQty = DB.roundQty(incQty);
    decQty = DB.roundQty(decQty);
    const netQty = DB.roundQty(incQty - decQty);
    const netVal = Math.round(incVal - decVal);

    return {
      ...r,
      status: r.status || "completed",
      createdAt: r.createdAt || r.time || (r.date ? r.date + "T00:00:00" : ""),
      createdByName: r.createdByName || r.createdBy || "—",
      items,
      totalItems: items.length,
      totalActualQty: DB.roundQty(totalAct),
      totalIncreaseQty: r.totalIncreaseQty != null ? DB.roundQty(r.totalIncreaseQty) : incQty,
      totalIncreaseVal: r.totalIncreaseVal != null ? Math.round(r.totalIncreaseVal) : Math.round(incVal),
      totalDecreaseQty: r.totalDecreaseQty != null ? DB.roundQty(r.totalDecreaseQty) : decQty,
      totalDecreaseVal: r.totalDecreaseVal != null ? Math.round(r.totalDecreaseVal) : Math.round(decVal),
      totalDiff: r.totalDiff != null ? DB.roundQty(r.totalDiff) : netQty,
      totalDiffVal: r.totalDiffVal != null ? Math.round(r.totalDiffVal) : netVal,
    };
  }

  function recalcLine(line, prod) {
    const cost = prod ? (Number(prod.costPrice) || 0) : (Number(line.costPrice) || 0);
    line.costPrice = cost;

    if (line.hasLots && Array.isArray(line.lots) && line.lots.length) {
      let sumSys = 0;
      let sumAct = 0;
      line.lots.forEach((l) => {
        const s = DB.roundQty(parseFloat(l.systemQty) || 0);
        const a = DB.roundQty(Math.max(0, parseFloat(l.actualQty) || 0));
        l.systemQty = s;
        l.actualQty = a;
        l.diffQty = DB.roundQty(a - s);
        sumSys += s;
        sumAct += a;
      });
      line.systemStockBefore = DB.roundQty(sumSys);
      line.actualStock = DB.roundQty(sumAct);
    } else {
      line.hasLots = false;
      line.systemStockBefore = DB.roundQty(parseFloat(line.systemStockBefore) || 0);
      line.actualStock = DB.roundQty(Math.max(0, parseFloat(line.actualStock) || 0));
    }

    line.diffQty = DB.roundQty(line.actualStock - line.systemStockBefore);
    line.diffValue = Math.round(line.diffQty * cost);
    return line;
  }

  // ==================== MÀN HÌNH 1: DANH SÁCH LỊCH SỬ ====================
  function getTimeBounds() {
    const mode = $("#scTimeFilter") ? $("#scTimeFilter").value : "month";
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
      from: ($("#scFromDate") && $("#scFromDate").value) || "",
      to: ($("#scToDate") && $("#scToDate").value) || "",
    };
  }

  function renderList() {
    const all = (DB.get().stockChecks || []).map(normalizeRecord);
    const q = $("#scSearchList") ? $("#scSearchList").value : "";
    const status = $("#scStatusFilter") ? $("#scStatusFilter").value : "all";
    const { from, to } = getTimeBounds();

    const loadOlderBtn = $("#scLoadOlderBtn");
    if (loadOlderBtn) loadOlderBtn.hidden = !DB.isFirebase() || DB.isFullHistoryLoaded();

    const filtered = all.filter((r) => {
      if (status !== "all" && r.status !== status) return false;
      const d = r.date || (r.createdAt ? String(r.createdAt).slice(0, 10) : "");
      if (from && d && d < from) return false;
      if (to && d && d > to) return false;
      if (q && q.trim()) {
        const fields = [
          r.code,
          r.note,
          r.createdByName,
          ...(r.items || []).flatMap((it) => [it.name, it.code, it.note, it.lotCode]),
        ];
        if (!matchKeywords(fields, q)) return false;
      }
      return true;
    }).sort((a, b) => String(b.createdAt || b.date || "").localeCompare(String(a.createdAt || a.date || "")));

    // Thanh tóm tắt tính trên các phiếu Đã cân bằng trong kỳ lọc.
    const done = filtered.filter((r) => r.status === "completed");
    const sumInc = DB.roundQty(done.reduce((s, r) => s + (r.totalIncreaseQty || 0), 0));
    const sumDec = DB.roundQty(done.reduce((s, r) => s + (r.totalDecreaseQty || 0), 0));
    const sumNetVal = Math.round(done.reduce((s, r) => s + (r.totalDiffVal || 0), 0));
    const summaryEl = $("#scSummaryBar");
    if (summaryEl) {
      summaryEl.innerHTML = `
        <span class="dm-summary-item"><span class="muted">Đã cân bằng:</span> <b>${done.length}</b></span>
        <span class="dm-summary-item is-green"><span class="muted">Lệch tăng (+):</span> <b>+${sumInc.toLocaleString("vi-VN")}</b></span>
        <span class="dm-summary-item is-danger"><span class="muted">Lệch giảm (-):</span> <b>-${sumDec.toLocaleString("vi-VN")}</b></span>
        <span class="dm-summary-item"><span class="muted">Giá trị lệch ròng:</span> <b class="${diffClass(sumNetVal)}">${fmtSignedMoney(sumNetVal)}</b></span>
        <span class="muted" style="margin-left:auto;font-size:12.5px">Hiển thị ${filtered.length} phiếu</span>
      `;
    }

    const tbody = $("#scListTable");
    if (!tbody) return;
    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="10" class="muted" style="text-align:center;padding:28px">Chưa có phiếu kiểm kho nào trong kỳ lọc.</td></tr>`;
      return;
    }

    const isAdmin = canApproveStockCheck();
    tbody.innerHTML = filtered.map((r) => {
      const st = r.status;
      let acts = "";
      if (st === "draft") {
        acts = `
          <button type="button" class="btn btn-outline btn-sm" data-sc-act="edit" data-id="${esc(r.id)}" title="Mở sửa tiếp phiếu tạm">${icon("pencil", 14)} Sửa</button>
          <button type="button" class="btn btn-outline btn-sm" data-sc-act="delete" data-id="${esc(r.id)}" style="color:var(--red)" title="Xóa phiếu tạm">${icon("trash-2", 14)}</button>
        `;
      } else if (st === "completed") {
        acts = `
          <button type="button" class="btn btn-outline btn-sm" data-sc-act="view" data-id="${esc(r.id)}" title="Xem chi tiết">${icon("eye", 14)} Xem</button>
          ${isAdmin ? `<button type="button" class="btn btn-outline btn-sm" data-sc-act="cancel" data-id="${esc(r.id)}" style="color:var(--red)" title="Hủy phiếu và hoàn trả chênh lệch tồn kho">Hủy phiếu</button>` : ""}
        `;
      } else {
        acts = `<button type="button" class="btn btn-outline btn-sm" data-sc-act="view" data-id="${esc(r.id)}" title="Xem chi tiết">${icon("eye", 14)} Xem</button>`;
      }

      const incStr = r.totalIncreaseQty > 0 ? `+${r.totalIncreaseQty.toLocaleString("vi-VN")}` : "0";
      const decStr = r.totalDecreaseQty > 0 ? `-${r.totalDecreaseQty.toLocaleString("vi-VN")}` : "0";

      return `<tr>
        <td><b class="dm-num">${esc(r.code || "—")}</b></td>
        <td class="dm-num">${esc(fmtDateTime(r.createdAt || r.date))}</td>
        <td>${esc(r.createdByName || "—")}</td>
        <td class="num dm-num">${r.totalItems}</td>
        <td class="num dm-num ${r.totalIncreaseQty > 0 ? "sc-diff-pos" : "sc-diff-zero"}"><b>${incStr}</b></td>
        <td class="num dm-num ${r.totalDecreaseQty > 0 ? "sc-diff-neg" : "sc-diff-zero"}"><b>${decStr}</b></td>
        <td class="num dm-num ${st === "cancelled" ? "sc-diff-zero" : diffClass(r.totalDiffVal)}"><b>${fmtSignedMoney(r.totalDiffVal)}</b></td>
        <td class="dm-note-col">${esc(r.note || "—")}</td>
        <td class="ctr">${statusBadgeHTML(st)}</td>
        <td class="ctr"><div class="dm-act-btns">${acts}</div></td>
      </tr>`;
    }).join("");
  }

  function openDetailModal(rawReceipt) {
    if (!rawReceipt) return;
    const r = normalizeRecord(rawReceipt);
    const rows = r.items.map((it, idx) => {
      let subLots = "";
      if (Array.isArray(it.lots) && it.lots.length) {
        subLots = `<div class="muted" style="font-size:12px;margin-top:3px">${it.lots.map((l) =>
          `${esc(l.lotCode || "Lô")} (${fmtDateShort(l.expiryDate)}): tồn ${DB.roundQty(l.systemQty)} → đếm ${DB.roundQty(l.actualQty)} (${fmtSignedQty(l.diffQty)})`
        ).join("<br>")}</div>`;
      } else if (it.lotCode) {
        subLots = `<div class="muted" style="font-size:12px;margin-top:2px">Lô: ${esc(it.lotCode)}${it.expiryDate ? ` · HSD ${fmtDateShort(it.expiryDate)}` : ""}</div>`;
      }
      const noteInfo = it.note ? `<div class="muted" style="font-size:12px;margin-top:2px">Ghi chú: ${esc(it.note)}</div>` : "";
      return `<tr>
        <td class="ctr">${idx + 1}</td>
        <td>${esc(it.code || "—")}</td>
        <td><b>${esc(it.name || "")}</b> <span class="muted">(${esc(it.unit || "")})</span>${subLots}${noteInfo}</td>
        <td class="num dm-num">${it.systemStockBefore.toLocaleString("vi-VN")}</td>
        <td class="num dm-num"><b>${it.actualStock.toLocaleString("vi-VN")}</b></td>
        <td class="num dm-num ${diffClass(it.diffQty)}"><b>${fmtSignedQty(it.diffQty)}</b></td>
        <td class="num dm-num ${diffClass(it.diffValue)}"><b>${fmtSignedMoney(it.diffValue)}</b></td>
      </tr>`;
    }).join("");

    const cancelMeta = r.status === "cancelled"
      ? `<p class="muted" style="margin:6px 0 0;color:var(--red)">Đã hủy bởi <b>${esc(r.cancelledByName || "Quản trị")}</b> lúc ${esc(fmtDateTime(r.cancelledAt))} (đã hoàn trả chênh lệch tồn kho).</p>`
      : "";

    const card = openModal(`
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <h3 style="margin:0">${icon("clipboard-check", 18, "ico-blue")} Chi tiết phiếu kiểm kho ${esc(r.code || "")}</h3>
        ${statusBadgeHTML(r.status)}
      </div>
      <div class="muted" style="margin:8px 0 10px;font-size:13.5px">
        Người kiểm: <b>${esc(r.createdByName || "—")}</b> · Thời gian: ${esc(fmtDateTime(r.createdAt || r.date))}
        ${r.note ? `<br>Ghi chú: <b>${esc(r.note)}</b>` : ""}
        ${cancelMeta}
      </div>
      <div style="max-height:52vh;overflow:auto;border:1px solid var(--line);border-radius:10px">
        <table class="tbl" style="min-width:600px">
          <thead><tr><th class="ctr">STT</th><th>Mã hàng</th><th>Tên hàng</th><th class="num">Tồn trước kiểm</th><th class="num">Đếm thực tế</th><th class="num">SL lệch</th><th class="num">Giá trị lệch</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:18px;flex-wrap:wrap;margin-top:12px;font-size:14px">
        <span>Lệch tăng: <b class="dm-num sc-diff-pos">+${r.totalIncreaseQty.toLocaleString("vi-VN")}</b></span>
        <span>Lệch giảm: <b class="dm-num sc-diff-neg">-${r.totalDecreaseQty.toLocaleString("vi-VN")}</b></span>
        <span>Giá trị lệch ròng: <b class="dm-num ${diffClass(r.totalDiffVal)}">${fmtSignedMoney(r.totalDiffVal)}</b></span>
      </div>
      <div class="modal-actions">
        ${r.status === "completed" && canApproveStockCheck() ? `<button type="button" class="btn btn-danger" id="scModalCancelBtn">Hủy phiếu &amp; hoàn kho</button>` : ""}
        <button type="button" class="btn btn-primary" id="scModalCloseBtn">Đóng</button>
      </div>
    `, "xl");

    $("#scModalCloseBtn", card).onclick = () => closeModal();
    const cBtn = $("#scModalCancelBtn", card);
    if (cBtn) {
      cBtn.onclick = async () => {
        closeModal();
        await cancelCompletedStockCheck(rawReceipt.id);
      };
    }
  }

  // ==================== MÀN HÌNH 2: TẠO / SỬA PHIẾU KIỂM KHO ====================
  function switchPane(mode) {
    scMode = mode;
    const listPane = $("#scListPane");
    const editPane = $("#scEditorPane");
    if (listPane) listPane.hidden = mode !== "list";
    if (editPane) editPane.hidden = mode !== "editor";
    if (mode === "list") renderList();
    else renderEditor();
    window.scrollTo({ top: 0 });
  }

  function openNewReceipt() {
    if (!Auth.can("products")) { notify("Tài khoản này không có quyền kiểm kho."); return; }
    const me = Auth.me();
    scTab = "all";
    scDraft = {
      id: null,
      code: nextStockCheckCode(),
      date: todayStr(),
      createdAt: new Date().toISOString(),
      createdBy: me ? (me.username || "") : "",
      createdById: me ? me.id : "",
      createdByName: me ? (me.name || me.username || "Nhân viên") : "Nhân viên",
      status: "draft",
      note: "",
      items: [],
    };
    switchPane("editor");
    setTimeout(() => { const inp = $("#scProdSearch"); if (inp) inp.focus(); }, 60);
  }

  function openEditReceipt(id) {
    const r = (DB.get().stockChecks || []).find((x) => x.id === id);
    if (!r) { notify("Không tìm thấy phiếu kiểm kho."); return; }
    if ((r.status || "completed") !== "draft") { openDetailModal(r); return; }
    scTab = "all";
    scDraft = JSON.parse(JSON.stringify(r));
    const products = DB.get().products || [];
    scDraft.items = (scDraft.items || []).map((it) => {
      const prod = products.find((p) => p.id === it.productId);
      return recalcLine(it, prod);
    });
    switchPane("editor");
  }

  function buildLineFromProduct(prod) {
    DB.ensureLots(prod);
    const managed = hasManagedLots(prod);
    const activeLots = managed ? getActiveLots(prod) : [];
    const useLots = managed && activeLots.length > 0;
    const lots = useLots
      ? activeLots.map((l) => ({
          lotId: l.id,
          lotCode: l.code || "Lô",
          expiryDate: l.expiryDate || null,
          systemQty: DB.roundQty(parseFloat(l.qty) || 0),
          actualQty: DB.roundQty(parseFloat(l.qty) || 0),
          diffQty: 0,
        }))
      : [];
    const sysStock = useLots
      ? DB.roundQty(lots.reduce((s, l) => s + l.systemQty, 0))
      : DB.roundQty(prod.stock || 0);

    const line = {
      productId: prod.id,
      code: prod.code || "",
      name: prod.name || "",
      unit: prod.unit || "Cái",
      costPrice: Number(prod.costPrice) || 0,
      systemStockBefore: sysStock,
      actualStock: sysStock,
      diffQty: 0,
      diffValue: 0,
      note: "",
      hasLots: useLots,
      lots,
    };
    return recalcLine(line, prod);
  }

  function focusAndFlashRow(idx) {
    if (scTab !== "all") {
      scTab = "all";
      renderEditorLines();
    }
    const row = $(`#scLinesBody tr[data-idx="${idx}"]:not(.dm-lot-row)`);
    if (!row) return;
    row.scrollIntoView({ behavior: "smooth", block: "center" });
    row.classList.remove("sc-row-flash");
    void row.offsetWidth;
    row.classList.add("sc-row-flash");
    const inp = row.querySelector(".sc-act-input:not([readonly])") || $(`#scLinesBody tr.dm-lot-row[data-idx="${idx}"] .sc-lot-act-input`);
    if (inp) { inp.focus(); inp.select(); }
  }

  function addProductToDraft(prod, fromScan = false) {
    if (!scDraft || !prod) return;
    if (prod.isBundle) { notify("Không kiểm kho trực tiếp giỏ quà/combo. Hãy kiểm từng mặt hàng thành phần."); return; }

    const exIdx = scDraft.items.findIndex((it) => it.productId === prod.id);
    if (exIdx >= 0) {
      const ex = scDraft.items[exIdx];
      const incMode = !!($("#scScanIncMode") && $("#scScanIncMode").checked);
      // Công tắc Cộng dồn +1 khi quét: chỉ áp dụng khi bật, không phải hàng cân Kg và không quản lý nhiều lô.
      if (incMode && !isDecimalUnit(ex.unit) && !ex.hasLots) {
        ex.actualStock = DB.roundQty((parseFloat(ex.actualStock) || 0) + 1);
        recalcLine(ex, prod);
        renderEditorLines();
        renderEditorTotals();
        focusAndFlashRow(exIdx);
      } else {
        focusAndFlashRow(exIdx);
        if (fromScan && incMode && (isDecimalUnit(ex.unit) || ex.hasLots)) {
          notify(`"${prod.name}" là hàng cân/nhiều lô — vui lòng nhập trực tiếp số đếm thực tế.`);
        }
      }
      return;
    }

    const line = buildLineFromProduct(prod);
    scDraft.items.unshift(line);
    if (scTab !== "all") scTab = "all";
    renderEditorLines();
    renderEditorTotals();
    setTimeout(() => focusAndFlashRow(0), 20);
  }

  // Modal "+ Chọn theo nhóm" nạp hàng loạt sản phẩm theo nhóm hàng.
  function openPickGroupModal() {
    if (!scDraft) return;
    const cats = DB.get().categories || [];
    const card = openModal(`
      <h3>${icon("layers", 18, "ico-blue")} Chọn hàng theo nhóm để kiểm kho</h3>
      <div style="display:flex;flex-direction:column;gap:10px;margin-top:10px">
        <label>Nhóm hàng
          <select id="scGrpSelect">
            <option value="">Tất cả nhóm hàng</option>
            ${cats.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("")}
          </select>
        </label>
        <label class="check" style="margin:0"><input id="scGrpOnlyStock" type="checkbox" checked> Chỉ lấy hàng còn tồn (&gt; 0)</label>
        <p id="scGrpCount" class="muted" style="margin:0;font-size:13px"></p>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn btn-outline" id="scGrpCancel">Hủy</button>
        <button type="button" class="btn btn-primary" id="scGrpApply">Thêm vào phiếu</button>
      </div>
    `);

    const getMatches = () => {
      const catId = $("#scGrpSelect", card).value;
      const onlyStock = $("#scGrpOnlyStock", card).checked;
      const existing = new Set(scDraft.items.map((it) => it.productId));
      return (DB.get().products || []).filter((p) =>
        !p.isBundle &&
        (!catId || p.categoryId === catId) &&
        (!onlyStock || DB.roundQty(p.stock || 0) > 0) &&
        !existing.has(p.id)
      );
    };

    const updCount = () => {
      const list = getMatches();
      $("#scGrpCount", card).textContent = list.length
        ? `Sẽ thêm ${list.length} mặt hàng chưa có trong phiếu.`
        : "Không có mặt hàng mới nào khớp điều kiện lọc.";
    };
    updCount();
    $("#scGrpSelect", card).addEventListener("change", updCount);
    $("#scGrpOnlyStock", card).addEventListener("change", updCount);
    $("#scGrpCancel", card).onclick = () => closeModal();
    $("#scGrpApply", card).onclick = () => {
      const list = getMatches();
      if (!list.length) { notify("Không có mặt hàng mới nào để thêm."); return; }
      list.forEach((p) => scDraft.items.push(buildLineFromProduct(p)));
      closeModal();
      scTab = "all";
      renderEditorLines();
      renderEditorTotals();
      notify(`Đã thêm ${list.length} mặt hàng vào phiếu kiểm kho.`);
    };
  }

  function renderEditor() {
    if (!scDraft) return;
    const titleEl = $("#scEditorTitle");
    if (titleEl) titleEl.textContent = scDraft.id ? `Sửa phiếu kiểm kho ${scDraft.code}` : "Tạo phiếu kiểm kho";
    const metaCreator = $("#scMetaCreator");
    if (metaCreator) metaCreator.textContent = scDraft.createdByName || "—";
    const metaTime = $("#scMetaTime");
    if (metaTime) metaTime.textContent = fmtDateTime(scDraft.createdAt);
    const metaCode = $("#scMetaCode");
    if (metaCode) metaCode.textContent = scDraft.code || "—";
    const metaStatus = $("#scMetaStatus");
    if (metaStatus) metaStatus.innerHTML = statusBadgeHTML(scDraft.status || "draft");
    const noteEl = $("#scVoucherNote");
    if (noteEl && noteEl.value !== (scDraft.note || "")) noteEl.value = scDraft.note || "";

    const isAdmin = canApproveStockCheck();
    const completeBtn = $("#scCompleteBtn");
    const staffHint = $("#scStaffHint");
    if (completeBtn) {
      completeBtn.disabled = !isAdmin;
      completeBtn.title = isAdmin ? "Hoàn thành và cân bằng tồn kho" : "Chỉ Quản trị viên mới có quyền cân bằng kho";
    }
    if (staffHint) {
      if (!isAdmin) {
        staffHint.hidden = false;
        staffHint.textContent = "Tài khoản nhân viên chỉ được Lưu tạm. Quản trị viên sẽ kiểm tra và bấm Hoàn thành để cân bằng tồn kho.";
      } else {
        staffHint.hidden = true;
      }
    }

    renderEditorLines();
    renderEditorTotals();
  }

  function updateTabCounters() {
    if (!scDraft) return;
    const total = scDraft.items.length;
    let matchCount = 0;
    let diffCount = 0;
    scDraft.items.forEach((it) => {
      if (DB.roundQty(it.diffQty || 0) === 0) matchCount++;
      else diffCount++;
    });
    const a = $("#scTabAll"); if (a) a.textContent = String(total);
    const m = $("#scTabMatch"); if (m) m.textContent = String(matchCount);
    const d = $("#scTabDiff"); if (d) d.textContent = String(diffCount);
    $$("#scFilterTabs .sc-ftab").forEach((b) => b.classList.toggle("active", b.dataset.scTab === scTab));
  }

  function renderEditorTotals() {
    if (!scDraft) return;
    let totalAct = 0, incQty = 0, incVal = 0, decQty = 0, decVal = 0;
    scDraft.items.forEach((it) => {
      totalAct += (parseFloat(it.actualStock) || 0);
      const d = DB.roundQty(it.diffQty || 0);
      const dv = Math.round(Number(it.diffValue) || 0);
      if (d > 0) { incQty += d; incVal += dv; }
      else if (d < 0) { decQty += Math.abs(d); decVal += Math.abs(dv); }
    });
    incQty = DB.roundQty(incQty);
    decQty = DB.roundQty(decQty);
    const netQty = DB.roundQty(incQty - decQty);
    const netVal = Math.round(incVal - decVal);

    const elItems = $("#scTotalItems");
    if (elItems) elItems.textContent = String(scDraft.items.length);
    const elAct = $("#scTotalActual");
    if (elAct) elAct.textContent = DB.roundQty(totalAct).toLocaleString("vi-VN");
    const elInc = $("#scTotalInc");
    if (elInc) elInc.textContent = `+${incQty.toLocaleString("vi-VN")} (+${fmt(incVal)}đ)`;
    const elDec = $("#scTotalDec");
    if (elDec) elDec.textContent = `-${decQty.toLocaleString("vi-VN")} (-${fmt(decVal)}đ)`;
    const elNet = $("#scTotalNet");
    if (elNet) {
      elNet.className = "dm-num " + diffClass(netVal || netQty);
      elNet.textContent = `${fmtSignedQty(netQty)} (${fmtSignedMoney(netVal)})`;
    }
    updateTabCounters();
  }

  function renderEditorLines() {
    const tbody = $("#scLinesBody");
    const emptyEl = $("#scLinesEmpty");
    if (!tbody || !scDraft) return;

    updateTabCounters();

    if (!scDraft.items.length) {
      tbody.innerHTML = "";
      if (emptyEl) emptyEl.hidden = false;
      return;
    }
    if (emptyEl) emptyEl.hidden = true;

    const products = DB.get().products || [];
    const visiblePairs = scDraft.items
      .map((line, idx) => {
        const prod = products.find((p) => p.id === line.productId);
        recalcLine(line, prod);
        return { line, idx, prod };
      })
      .filter(({ line }) => {
        if (scTab === "match") return DB.roundQty(line.diffQty) === 0;
        if (scTab === "diff") return DB.roundQty(line.diffQty) !== 0;
        return true;
      });

    if (!visiblePairs.length) {
      tbody.innerHTML = `<tr><td colspan="8" class="muted" style="text-align:center;padding:24px">Không có mặt hàng nào ở mục lọc này.</td></tr>`;
      return;
    }

    tbody.innerHTML = visiblePairs.map(({ line, idx }, visPos) => {
      const qtyReadonly = line.hasLots ? "readonly" : "";
      const actCell = line.hasLots
        ? `<input type="number" class="sc-act-input is-readonly" data-idx="${idx}" value="${line.actualStock}" readonly>`
        : `<div class="sc-act-wrap">
            <input type="number" class="sc-act-input" data-idx="${idx}" min="0" step="${qtyStepFor(line.unit)}" value="${line.actualStock}">
            <button type="button" class="sc-zero-btn" data-sc-zero="${idx}" title="Đưa thực tế về 0">Hết hàng</button>
          </div>`;

      let lotsRowHtml = "";
      if (line.hasLots && Array.isArray(line.lots) && line.lots.length) {
        const lotLinesHtml = line.lots.map((l, lIdx) => {
          const expCls = lotExpiryClass(l.expiryDate);
          return `<div class="sc-lot-line ${expCls}">
            <div class="sc-lot-meta">
              <b>${esc(l.lotCode || "Lô")}</b>
              <span class="muted">· HSD: ${esc(lotExpiryTag(l.expiryDate))}</span>
              <span class="muted">· Tồn: <b class="dm-num">${l.systemQty.toLocaleString("vi-VN")}</b></span>
            </div>
            <div class="sc-lot-ctrl">
              <span class="muted" style="font-size:12px">Thực tế:</span>
              <input type="number" class="sc-lot-act-input" data-idx="${idx}" data-lidx="${lIdx}" min="0" step="${qtyStepFor(line.unit)}" value="${l.actualQty}">
              <span class="dm-num ${diffClass(l.diffQty)}" data-sc-ldiff="${idx}-${lIdx}" style="min-width:44px;text-align:right;font-weight:700">${fmtSignedQty(l.diffQty)}</span>
              <button type="button" class="sc-zero-btn" data-sc-lot-zero="${idx}-${lIdx}" title="Đưa lô này về 0">Hết</button>
            </div>
          </div>`;
        }).join("");

        lotsRowHtml = `<tr class="dm-lot-row" data-idx="${idx}">
          <td colspan="2"></td>
          <td colspan="6"><div class="sc-lot-list">${lotLinesHtml}</div></td>
        </tr>`;
      }

      return `<tr data-idx="${idx}">
        <td class="dm-col-del"><button type="button" class="dm-del-btn" data-sc-del="${idx}" title="Xóa dòng">${icon("trash-2", 15)}</button></td>
        <td class="dm-col-stt dm-num">${visPos + 1}</td>
        <td class="dm-col-code dm-num">${esc(line.code || "")}</td>
        <td class="dm-col-name">
          <div class="dm-item-name">${esc(line.name || "")} <span class="dm-item-stock">${esc(line.unit || "")}</span></div>
          <input type="text" class="dm-line-note sc-line-note" data-idx="${idx}" placeholder="Ghi chú lý do lệch…" value="${esc(line.note || "")}">
        </td>
        <td class="num sc-col-sys dm-num">${line.systemStockBefore.toLocaleString("vi-VN")}</td>
        <td class="num sc-col-act">${actCell}</td>
        <td class="num sc-col-diff dm-num ${diffClass(line.diffQty)}" data-sc-diff="${idx}">${fmtSignedQty(line.diffQty)}</td>
        <td class="num dm-col-val dm-num ${diffClass(line.diffValue)}" data-sc-val="${idx}">${fmtSignedMoney(line.diffValue)}</td>
      </tr>${lotsRowHtml}`;
    }).join("");
  }

  // ==================== DROPDOWN TÌM HÀNG ====================
  function hideProdSuggest() {
    const box = $("#scProdSuggest");
    if (box) box.hidden = true;
    scSuggestItems = [];
    scSuggestIdx = -1;
  }

  function renderProdSuggest(query) {
    const box = $("#scProdSuggest");
    if (!box) return;
    const q = String(query || "").trim();
    if (!q) { hideProdSuggest(); return; }

    const products = (DB.get().products || []).filter((p) => !p.isBundle);
    const matches = products
      .filter((p) => matchKeywords([p.name, p.code, ...((p.lots || []).map((l) => l.code))], q))
      .slice(0, 15);

    scSuggestItems = matches;
    scSuggestIdx = matches.length ? 0 : -1;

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
          <div>Tồn: <b>${DB.roundQty(p.stock || 0)}</b></div>
          <div class="muted">Vốn: ${fmt(p.costPrice || 0)}đ</div>
        </div>
      </button>
    `).join("");
    box.hidden = false;
  }

  function pickProdSuggest(idx) {
    const prod = scSuggestItems[idx];
    if (!prod) return;
    addProductToDraft(prod, false);
    const inp = $("#scProdSearch");
    if (inp) inp.value = "";
    hideProdSuggest();
  }

  // ==================== LƯU TẠM / HOÀN THÀNH / XÓA / HỦY ====================
  function buildPayload(status) {
    const me = Auth.me();
    const nowIso = new Date().toISOString();
    const products = DB.get().products || [];
    const items = scDraft.items.map((it) => {
      const prod = products.find((p) => p.id === it.productId);
      recalcLine(it, prod);
      return {
        productId: it.productId,
        code: it.code || "",
        name: it.name || "",
        unit: it.unit || "Cái",
        costPrice: Number(it.costPrice) || 0,
        systemStockBefore: DB.roundQty(it.systemStockBefore),
        actualStock: DB.roundQty(it.actualStock),
        diffQty: DB.roundQty(it.diffQty),
        diffValue: Math.round(it.diffValue || 0),
        // Giữ thêm trường tương thích cũ cho các nơi đọc cũ (như backfillActivity).
        systemQty: DB.roundQty(it.systemStockBefore),
        countedQty: DB.roundQty(it.actualStock),
        diff: DB.roundQty(it.diffQty),
        note: String(it.note || "").trim(),
        hasLots: !!it.hasLots,
        lots: Array.isArray(it.lots) ? it.lots.map((l) => ({
          lotId: l.lotId,
          lotCode: l.lotCode || "",
          expiryDate: l.expiryDate || null,
          systemQty: DB.roundQty(l.systemQty || 0),
          actualQty: DB.roundQty(l.actualQty || 0),
          diffQty: DB.roundQty((l.actualQty || 0) - (l.systemQty || 0)),
        })) : [],
      };
    });

    let incQty = 0, incVal = 0, decQty = 0, decVal = 0, totalAct = 0;
    items.forEach((it) => {
      totalAct += it.actualStock;
      if (it.diffQty > 0) { incQty += it.diffQty; incVal += it.diffValue; }
      else if (it.diffQty < 0) { decQty += Math.abs(it.diffQty); decVal += Math.abs(it.diffValue); }
    });
    incQty = DB.roundQty(incQty);
    decQty = DB.roundQty(decQty);

    return {
      id: scDraft.id || DB.uid("kk"),
      code: scDraft.code || nextStockCheckCode(),
      date: scDraft.date || todayStr(),
      time: scDraft.createdAt || nowIso,
      createdAt: scDraft.createdAt || nowIso,
      updatedAt: nowIso,
      createdBy: scDraft.createdBy || (me ? me.username : ""),
      createdById: scDraft.createdById || (me ? me.id : ""),
      createdByName: scDraft.createdByName || (me ? (me.name || me.username || "Nhân viên") : "Nhân viên"),
      status,
      note: String(($("#scVoucherNote") ? $("#scVoucherNote").value : scDraft.note) || "").trim(),
      items,
      totalItems: items.length,
      totalActualQty: DB.roundQty(totalAct),
      totalIncreaseQty: incQty,
      totalIncreaseVal: Math.round(incVal),
      totalDecreaseQty: decQty,
      totalDecreaseVal: Math.round(decVal),
      totalDiff: DB.roundQty(incQty - decQty),
      totalDiffVal: Math.round(incVal - decVal),
    };
  }

  async function saveDraft() {
    if (scSaving || !scDraft) return;
    if (!scDraft.items.length) { notify("Vui lòng thêm ít nhất 1 mặt hàng trước khi lưu tạm."); return; }

    scSaving = true;
    const btn = $("#scSaveDraftBtn");
    const oldHtml = btn ? btn.innerHTML : "";
    if (btn) { btn.disabled = true; btn.innerHTML = `${icon("loader", 15, "ico-spin")} Đang lưu…`; }
    try {
      const payload = buildPayload("draft");
      await DB.put("stockChecks", payload);
      scDraft.id = payload.id;
      notify(`Đã lưu tạm phiếu kiểm kho ${payload.code} (chưa cân bằng tồn kho).`);
      switchPane("list");
    } catch (e) {
      console.error("Lỗi lưu tạm phiếu kiểm kho:", e);
      notify("Lưu tạm chưa xong: " + (e && e.message ? e.message : "kiểm tra mạng rồi thử lại."));
    } finally {
      scSaving = false;
      if (btn) { btn.disabled = false; btn.innerHTML = oldHtml; }
    }
  }

  async function completeStockCheck() {
    if (scSaving || !scDraft) return;
    if (!canApproveStockCheck()) {
      notify("Chỉ Quản trị viên mới có quyền Hoàn thành (Cân bằng kho).");
      return;
    }
    if (!scDraft.items.length) { notify("Vui lòng thêm ít nhất 1 mặt hàng để kiểm kho."); return; }

    const preview = buildPayload("completed");
    const changedCount = preview.items.filter((it) => it.diffQty !== 0).length;
    if (!confirm(`Xác nhận HOÀN THÀNH (Cân bằng kho) phiếu ${preview.code}?\n\n• Số mặt hàng kiểm: ${preview.items.length} (${changedCount} mặt hàng lệch tồn)\n• Lệch tăng: +${preview.totalIncreaseQty} (+${fmt(preview.totalIncreaseVal)}đ)\n• Lệch giảm: -${preview.totalDecreaseQty} (-${fmt(preview.totalDecreaseVal)}đ)\n• Giá trị lệch ròng: ${fmtSignedMoney(preview.totalDiffVal)}\n\nTồn kho sản phẩm và tồn từng lô sẽ được cập nhật đúng bằng số Thực tế đã đếm.`)) {
      return;
    }

    scSaving = true;
    const btn = $("#scCompleteBtn");
    const draftBtn = $("#scSaveDraftBtn");
    const oldHtml = btn ? btn.innerHTML : "";
    if (btn) { btn.disabled = true; btn.innerHTML = `${icon("loader", 15, "ico-spin")} Đang cân bằng…`; }
    if (draftBtn) draftBtn.disabled = true;

    try {
      // 1. Tải bản mới nhất từ Firestore cho toàn bộ sản phẩm trong phiếu.
      const uniquePids = [...new Set(preview.items.map((it) => it.productId))];
      const freshMap = new Map();
      for (const pid of uniquePids) {
        const fresh = await DB.getDoc("products", pid);
        if (!fresh) throw new Error(`Sản phẩm (ID: ${pid}) không còn tồn tại trên hệ thống.`);
        DB.ensureLots(fresh);
        freshMap.set(pid, JSON.parse(JSON.stringify(fresh)));
      }

      // 2. Cập nhật tồn kho theo số Thực tế và ghi chính xác systemStockBefore / diffQty thực tế.
      let incQty = 0, incVal = 0, decQty = 0, decVal = 0, totalAct = 0;
      for (const it of preview.items) {
        const prod = freshMap.get(it.productId);
        const cost = Number(prod.costPrice) || Number(it.costPrice) || 0;
        it.costPrice = cost;

        if (it.hasLots && it.lots.length && Array.isArray(prod.lots) && prod.lots.length) {
          let sumBefore = 0;
          let sumAfter = 0;
          it.lots.forEach((l) => {
            const target = prod.lots.find((x) => x.id === l.lotId);
            const before = target ? DB.roundQty(parseFloat(target.qty) || 0) : 0;
            const after = DB.roundQty(Math.max(0, parseFloat(l.actualQty) || 0));
            l.systemQty = before;
            l.actualQty = after;
            l.diffQty = DB.roundQty(after - before);
            if (target) target.qty = after;
            sumBefore += before;
            sumAfter += after;
          });
          DB.recalcStock(prod);
          it.systemStockBefore = DB.roundQty(sumBefore);
          it.actualStock = DB.roundQty(sumAfter);
        } else {
          const before = DB.roundQty(prod.stock || 0);
          const after = DB.roundQty(Math.max(0, parseFloat(it.actualStock) || 0));
          it.systemStockBefore = before;
          it.actualStock = after;
          if (Array.isArray(prod.lots) && prod.lots.length) {
            // Hàng không quản lý HSD nhưng có 1 lô mặc định bên dưới -> đồng bộ giữ nhất quán.
            prod.lots[0].qty = after;
            for (let k = 1; k < prod.lots.length; k++) prod.lots[k].qty = 0;
            DB.recalcStock(prod);
          } else {
            prod.stock = after;
          }
        }

        it.diffQty = DB.roundQty(it.actualStock - it.systemStockBefore);
        it.diffValue = Math.round(it.diffQty * cost);
        it.systemQty = it.systemStockBefore;
        it.countedQty = it.actualStock;
        it.diff = it.diffQty;

        totalAct += it.actualStock;
        if (it.diffQty > 0) { incQty += it.diffQty; incVal += it.diffValue; }
        else if (it.diffQty < 0) { decQty += Math.abs(it.diffQty); decVal += Math.abs(it.diffValue); }
      }

      preview.totalActualQty = DB.roundQty(totalAct);
      preview.totalIncreaseQty = DB.roundQty(incQty);
      preview.totalIncreaseVal = Math.round(incVal);
      preview.totalDecreaseQty = DB.roundQty(decQty);
      preview.totalDecreaseVal = Math.round(decVal);
      preview.totalDiff = DB.roundQty(incQty - decQty);
      preview.totalDiffVal = Math.round(incVal - decVal);

      // 3. Ghi sản phẩm đã cân bằng, sau đó ghi phiếu kiểm kho.
      for (const prod of freshMap.values()) {
        await DB.put("products", prod);
      }
      const me = Auth.me();
      preview.completedAt = new Date().toISOString();
      preview.completedById = me ? me.id : "";
      preview.completedByName = me ? (me.name || me.username || "Quản trị") : "Quản trị";
      await DB.put("stockChecks", preview);

      const realChanged = preview.items.filter((it) => it.diffQty !== 0).length;
      DB.logActivity(
        `Kiểm kho ${preview.code}: ${preview.items.length} món, ${realChanged} món lệch (${fmtSignedQty(preview.totalDiff)})`,
        preview.totalDiffVal,
        "clipboard-check"
      );

      notify(`Đã cân bằng kho phiếu ${preview.code} (${preview.items.length} món, ${realChanged} món cập nhật tồn).`);
      scDraft = null;
      switchPane("list");
    } catch (e) {
      console.error("Lỗi cân bằng kho:", e);
      notify("Cân bằng kho chưa xong: " + (e && e.message ? e.message : "kiểm tra mạng rồi thử lại."));
    } finally {
      scSaving = false;
      if (btn) { btn.disabled = !canApproveStockCheck(); btn.innerHTML = oldHtml; }
      if (draftBtn) draftBtn.disabled = false;
    }
  }

  async function deleteDraftReceipt(id) {
    const r = (DB.get().stockChecks || []).find((x) => x.id === id);
    if (!r || (r.status || "completed") !== "draft") return;
    if (!confirm(`Xóa phiếu tạm ${r.code}? Phiếu tạm chưa làm thay đổi tồn kho.`)) return;
    try {
      await DB.remove("stockChecks", id);
      notify(`Đã xóa phiếu tạm ${r.code}.`);
      renderList();
    } catch (e) {
      notify("Xóa phiếu tạm chưa được: " + (e && e.message ? e.message : "kiểm tra mạng."));
    }
  }

  async function cancelCompletedStockCheck(id) {
    if (!canApproveStockCheck()) {
      notify("Chỉ Quản trị viên mới được hủy phiếu kiểm kho đã cân bằng.");
      return;
    }
    const raw = (DB.get().stockChecks || []).find((x) => x.id === id);
    if (!raw || (raw.status || "completed") !== "completed") return;
    const r = normalizeRecord(raw);

    if (!confirm(`Xác nhận HỦY phiếu kiểm kho ${r.code}?\n\nHệ thống sẽ tự động hoàn trả lại đúng phần chênh lệch đã điều chỉnh cho tồn kho và từng lô (ép tối thiểu về 0 tránh tồn âm).`)) {
      return;
    }

    try {
      const uniquePids = [...new Set(r.items.map((it) => it.productId).filter(Boolean))];
      const freshMap = new Map();
      for (const pid of uniquePids) {
        const fresh = await DB.getDoc("products", pid);
        if (!fresh) continue;
        DB.ensureLots(fresh);
        freshMap.set(pid, JSON.parse(JSON.stringify(fresh)));
      }

      // Hoàn trả phần chênh lệch ngược lại (-diffQty), ép tối thiểu về 0.
      for (const it of r.items) {
        const prod = freshMap.get(it.productId);
        if (!prod) continue;
        if (Array.isArray(it.lots) && it.lots.length && Array.isArray(prod.lots) && prod.lots.length) {
          it.lots.forEach((l) => {
            const d = DB.roundQty(l.diffQty != null ? l.diffQty : ((l.actualQty || 0) - (l.systemQty || 0)));
            if (d === 0) return;
            const target = prod.lots.find((x) => x.id === l.lotId)
              || prod.lots.find((x) => l.lotCode && String(x.code || "").toLowerCase() === String(l.lotCode).toLowerCase());
            if (target) target.qty = Math.max(0, DB.roundQty((parseFloat(target.qty) || 0) - d));
          });
          DB.recalcStock(prod);
        } else if (it.lotId && Array.isArray(prod.lots) && prod.lots.length) {
          // Tương thích phiếu cũ lưu 1 lô / dòng
          const target = prod.lots.find((x) => x.id === it.lotId);
          if (target) {
            target.qty = Math.max(0, DB.roundQty((parseFloat(target.qty) || 0) - it.diffQty));
            DB.recalcStock(prod);
          }
        } else if (it.diffQty !== 0) {
          if (Array.isArray(prod.lots) && prod.lots.length) {
            prod.lots[0].qty = Math.max(0, DB.roundQty((parseFloat(prod.lots[0].qty) || 0) - it.diffQty));
            DB.recalcStock(prod);
          } else {
            prod.stock = Math.max(0, DB.roundQty((prod.stock || 0) - it.diffQty));
          }
        }
      }

      for (const prod of freshMap.values()) {
        await DB.put("products", prod);
      }

      const me = Auth.me();
      const updated = {
        ...raw,
        status: "cancelled",
        cancelledAt: new Date().toISOString(),
        cancelledById: me ? me.id : "",
        cancelledByName: me ? (me.name || me.username || "Quản trị") : "Quản trị",
      };
      await DB.put("stockChecks", updated);

      DB.logActivity(`Hủy phiếu kiểm kho ${r.code} (hoàn chênh lệch tồn)`, r.totalDiffVal || 0, "rotate-ccw");
      notify(`Đã hủy phiếu kiểm kho ${r.code} và hoàn trả chênh lệch tồn kho.`);
      renderList();
    } catch (e) {
      console.error("Lỗi hủy phiếu kiểm kho:", e);
      notify("Hủy phiếu chưa thành công: " + (e && e.message ? e.message : "kiểm tra mạng rồi thử lại."));
    }
  }

  // ==================== GẮN SỰ KIỆN 1 LẦN ====================
  function wireOnce() {
    if (scWired) return;
    scWired = true;

    const backToProd = $("#scBackToProductsBtn");
    if (backToProd) backToProd.addEventListener("click", () => showView("products"));

    const createBtn = $("#scCreateBtn");
    if (createBtn) createBtn.addEventListener("click", openNewReceipt);

    const refreshBtn = $("#scRefreshBtn");
    if (refreshBtn) refreshBtn.addEventListener("click", async () => {
      if (!DB.isFirebase()) { renderList(); return; }
      refreshBtn.disabled = true;
      try {
        await DB.reloadCollections(["stockChecks", "products"]);
        renderList();
        notify("Đã làm mới danh sách phiếu kiểm kho.");
      } catch (e) {
        notify("Làm mới chưa được, kiểm tra mạng rồi thử lại.");
      } finally {
        refreshBtn.disabled = false;
      }
    });

    const loadOlderBtn = $("#scLoadOlderBtn");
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

    ["#scSearchList", "#scStatusFilter", "#scFromDate", "#scToDate"].forEach((sel) => {
      const el = $(sel);
      if (el) el.addEventListener(sel === "#scSearchList" ? "input" : "change", renderList);
    });

    const timeSel = $("#scTimeFilter");
    if (timeSel) timeSel.addEventListener("change", () => {
      const customBox = $("#scCustomDates");
      if (customBox) customBox.hidden = timeSel.value !== "custom";
      if (timeSel.value === "custom") {
        const fromEl = $("#scFromDate");
        const toEl = $("#scToDate");
        if (fromEl && !fromEl.value) fromEl.value = todayStr();
        if (toEl && !toEl.value) toEl.value = todayStr();
      }
      renderList();
    });

    const listTbl = $("#scListTable");
    if (listTbl) listTbl.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-sc-act]");
      if (!btn) return;
      const act = btn.dataset.scAct;
      const id = btn.dataset.id;
      if (act === "edit") openEditReceipt(id);
      else if (act === "delete") deleteDraftReceipt(id);
      else if (act === "cancel") cancelCompletedStockCheck(id);
      else if (act === "view") {
        const raw = (DB.get().stockChecks || []).find((x) => x.id === id);
        openDetailModal(raw);
      }
    });

    const backBtn = $("#scEditorBackBtn");
    if (backBtn) backBtn.addEventListener("click", () => {
      if (scDraft && scDraft.items.length && !confirm("Quay lại danh sách? Các thay đổi chưa lưu sẽ bị bỏ qua.")) return;
      scDraft = null;
      switchPane("list");
    });

    const pickGrpBtn = $("#scPickGroupBtn");
    if (pickGrpBtn) pickGrpBtn.addEventListener("click", openPickGroupModal);

    // Tab lọc nhanh Tất cả / Khớp / Lệch
    const filterTabs = $("#scFilterTabs");
    if (filterTabs) filterTabs.addEventListener("click", (e) => {
      const btn = e.target.closest(".sc-ftab");
      if (!btn) return;
      scTab = btn.dataset.scTab || "all";
      renderEditorLines();
    });

    // Tìm hàng + phím mũi tên + Enter
    const searchInp = $("#scProdSearch");
    if (searchInp) {
      searchInp.addEventListener("input", () => renderProdSuggest(searchInp.value));
      searchInp.addEventListener("focus", () => { if (searchInp.value.trim()) renderProdSuggest(searchInp.value); });
      searchInp.addEventListener("keydown", (e) => {
        if (!scSuggestItems.length) return;
        if (e.key === "ArrowDown") {
          e.preventDefault();
          scSuggestIdx = (scSuggestIdx + 1) % scSuggestItems.length;
          $$("#scProdSuggest .dm-suggest-item").forEach((el, i) => el.classList.toggle("is-active", i === scSuggestIdx));
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          scSuggestIdx = (scSuggestIdx - 1 + scSuggestItems.length) % scSuggestItems.length;
          $$("#scProdSuggest .dm-suggest-item").forEach((el, i) => el.classList.toggle("is-active", i === scSuggestIdx));
        } else if (e.key === "Enter") {
          e.preventDefault();
          pickProdSuggest(scSuggestIdx >= 0 ? scSuggestIdx : 0);
        } else if (e.key === "Escape") {
          hideProdSuggest();
        }
      });
    }

    const suggestBox = $("#scProdSuggest");
    if (suggestBox) suggestBox.addEventListener("click", (e) => {
      const item = e.target.closest(".dm-suggest-item");
      if (!item) return;
      pickProdSuggest(parseInt(item.dataset.sidx, 10));
    });

    document.addEventListener("click", (e) => {
      if (!e.target.closest(".sc-search-box")) hideProdSuggest();
    });

    // Quét mã vạch
    const scanBtn = $("#scProdScanBtn");
    if (scanBtn) scanBtn.addEventListener("click", () => {
      if (typeof openScanModal !== "function") { notify("Trình quét mã vạch chưa sẵn sàng."); return; }
      openScanModal((code) => {
        const clean = String(code || "").trim().toLowerCase();
        const prod = (DB.get().products || []).find((p) => !p.isBundle && String(p.code || "").trim().toLowerCase() === clean);
        if (prod) {
          addProductToDraft(prod, true);
        } else {
          if (searchInp) { searchInp.value = code; renderProdSuggest(code); searchInp.focus(); }
          notify(`Không khớp chính xác mã "${code}", đang hiển thị gợi ý gần giống.`);
        }
      }, "Đưa mã vạch mặt hàng cần kiểm kho vào khung hình.");
    });

    // Sự kiện bên trong bảng sản phẩm kiểm kho
    const linesBody = $("#scLinesBody");
    if (linesBody) {
      linesBody.addEventListener("click", (e) => {
        if (!scDraft) return;
        const delBtn = e.target.closest("[data-sc-del]");
        if (delBtn) {
          scDraft.items.splice(parseInt(delBtn.dataset.scDel, 10), 1);
          renderEditorLines();
          renderEditorTotals();
          return;
        }
        const zeroBtn = e.target.closest("[data-sc-zero]");
        if (zeroBtn) {
          const idx = parseInt(zeroBtn.dataset.scZero, 10);
          const line = scDraft.items[idx];
          if (!line) return;
          line.actualStock = 0;
          const prod = (DB.get().products || []).find((p) => p.id === line.productId);
          recalcLine(line, prod);
          renderEditorLines();
          renderEditorTotals();
          return;
        }
        const lotZero = e.target.closest("[data-sc-lot-zero]");
        if (lotZero) {
          const [idxStr, lidxStr] = lotZero.dataset.scLotZero.split("-");
          const idx = parseInt(idxStr, 10);
          const lidx = parseInt(lidxStr, 10);
          const line = scDraft.items[idx];
          if (!line || !line.lots || !line.lots[lidx]) return;
          line.lots[lidx].actualQty = 0;
          const prod = (DB.get().products || []).find((p) => p.id === line.productId);
          recalcLine(line, prod);
          renderEditorLines();
          renderEditorTotals();
        }
      });

      linesBody.addEventListener("input", (e) => {
        if (!scDraft) return;
        const idx = parseInt(e.target.dataset.idx, 10);
        const line = scDraft.items[idx];
        if (!line) return;
        const prod = (DB.get().products || []).find((p) => p.id === line.productId);

        if (e.target.classList.contains("sc-line-note")) {
          line.note = e.target.value;
          return;
        }
        if (e.target.classList.contains("sc-act-input") && !line.hasLots) {
          const raw = parseFloat(e.target.value);
          line.actualStock = isNaN(raw) ? 0 : Math.max(0, raw);
          recalcLine(line, prod);
          const diffEl = linesBody.querySelector(`[data-sc-diff="${idx}"]`);
          if (diffEl) {
            diffEl.className = "num sc-col-diff dm-num " + diffClass(line.diffQty);
            diffEl.textContent = fmtSignedQty(line.diffQty);
          }
          const valEl = linesBody.querySelector(`[data-sc-val="${idx}"]`);
          if (valEl) {
            valEl.className = "num dm-col-val dm-num " + diffClass(line.diffValue);
            valEl.textContent = fmtSignedMoney(line.diffValue);
          }
          renderEditorTotals();
          return;
        }
        if (e.target.classList.contains("sc-lot-act-input")) {
          const lidx = parseInt(e.target.dataset.lidx, 10);
          if (!line.lots || !line.lots[lidx]) return;
          const raw = parseFloat(e.target.value);
          line.lots[lidx].actualQty = isNaN(raw) ? 0 : Math.max(0, raw);
          recalcLine(line, prod);
          const lDiff = linesBody.querySelector(`[data-sc-ldiff="${idx}-${lidx}"]`);
          if (lDiff) {
            lDiff.className = "dm-num " + diffClass(line.lots[lidx].diffQty);
            lDiff.textContent = fmtSignedQty(line.lots[lidx].diffQty);
          }
          const mainRow = linesBody.querySelector(`tr[data-idx="${idx}"]:not(.dm-lot-row)`);
          if (mainRow) {
            const actInp = mainRow.querySelector(".sc-act-input");
            if (actInp) actInp.value = line.actualStock;
            const diffEl = mainRow.querySelector(`[data-sc-diff="${idx}"]`);
            if (diffEl) {
              diffEl.className = "num sc-col-diff dm-num " + diffClass(line.diffQty);
              diffEl.textContent = fmtSignedQty(line.diffQty);
            }
            const valEl = mainRow.querySelector(`[data-sc-val="${idx}"]`);
            if (valEl) {
              valEl.className = "num dm-col-val dm-num " + diffClass(line.diffValue);
              valEl.textContent = fmtSignedMoney(line.diffValue);
            }
          }
          renderEditorTotals();
        }
      });
    }

    const noteEl = $("#scVoucherNote");
    if (noteEl) noteEl.addEventListener("input", () => { if (scDraft) scDraft.note = noteEl.value; });

    const saveDraftBtn = $("#scSaveDraftBtn");
    if (saveDraftBtn) saveDraftBtn.addEventListener("click", saveDraft);

    const completeBtn = $("#scCompleteBtn");
    if (completeBtn) completeBtn.addEventListener("click", completeStockCheck);
  }

  function renderStockChecks() {
    wireOnce();
    if (!scDraft) switchPane("list");
    else switchPane(scMode);
  }

  window.renderStockChecks = renderStockChecks;
})();
