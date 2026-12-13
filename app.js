/*
 * Hostel Khata — page rendering, forms, browser storage, and downloads.
 * Start with ledger.js to understand the calculations, then read this file.
 * No framework, server, account, payment gateway, or external API is used.
 */
(function () {
  "use strict";

  const Ledger = window.KhataLedger;
  const STORAGE_KEY = "hostel-khata-v1";
  const $ = id => document.getElementById(id);
  const views = {
    dashboard: "Dashboard", roommates: "Roommates", expenses: "Expenses",
    repayments: "Repayments", reports: "Monthly reports"
  };
  let state = Ledger.emptyState();
  let lastSavedText = null;
  let memoryOnly = false;
  let unreadableData = false;
  let pendingExternalChange = false;
  let confirmAction = null;
  let currentView = "dashboard";

  // ---------- Small formatting and DOM helpers ----------

  function today() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function thisMonth() { return today().slice(0, 7); }

  function uid(prefix) {
    const random = window.crypto && window.crypto.randomUUID ? window.crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    return `${prefix}-${random}`;
  }

  // All user-entered text is escaped before it is inserted into HTML.
  function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]));
  }

  function icon(name, className = "") {
    return `<svg class="${className}" aria-hidden="true"><use href="#icon-${name}"/></svg>`;
  }

  function money(amount, signed = false) {
    const sign = amount < 0 ? "−" : signed && amount > 0 ? "+" : "";
    const value = new Intl.NumberFormat("en-PK", {
      minimumFractionDigits: Math.abs(amount) % 100 ? 2 : 0,
      maximumFractionDigits: 2
    }).format(Math.abs(amount) / 100);
    return `${sign}Rs ${value}`;
  }

  function rupees(amount) { return (amount / 100).toFixed(2); }
  function balanceClass(amount) { return amount > 0 ? "positive" : amount < 0 ? "negative" : "neutral"; }
  function balanceLabel(amount) { return amount > 0 ? "Should receive" : amount < 0 ? "Owes" : "All settled"; }
  function member(id) { return state.members.find(person => person.id === id); }
  function memberName(id) { return member(id)?.name || "Unknown roommate"; }
  function categoryLabel(id) { return Ledger.CATEGORIES.find(category => category.id === id)?.label || "Other"; }
  function dateLabel(value) { return new Date(`${value}T12:00:00`).toLocaleDateString("en-PK", { day: "numeric", month: "short", year: "numeric" }); }
  function monthLabel(value) { return new Date(`${value}-01T12:00:00`).toLocaleDateString("en-PK", { month: "long", year: "numeric" }); }
  function validMonth(value) { return /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && Ledger.isValidDate(`${value}-01`); }

  function avatar(person) {
    const initials = person.name.trim().split(/\s+/).slice(0, 2).map(word => [...word][0]).join("").toUpperCase();
    const color = Math.max(0, state.members.findIndex(item => item.id === person.id)) % 6;
    return `<span class="avatar tone-${color}" aria-hidden="true">${escapeHTML(initials)}</span>`;
  }

  function personHTML(person) {
    return `${avatar(person)}<span class="person-meta"><span class="person-name">${escapeHTML(person.name)}</span><span class="person-subtitle">${escapeHTML(person.room || "Roommate")}${person.active ? "" : " · Archived"}</span></span>`;
  }

  function emptyHTML(symbol, title, description, action = "", label = "") {
    return `<div class="empty-state"><span class="empty-icon">${icon(symbol)}</span><h3>${escapeHTML(title)}</h3><p>${escapeHTML(description)}</p>${action ? `<button class="button secondary small" type="button" data-action="${action}">${escapeHTML(label)}</button>` : ""}</div>`;
  }

  function toast(message, isError = false) {
    const element = document.createElement("div");
    element.className = `toast${isError ? " error" : ""}`;
    element.setAttribute("role", isError ? "alert" : "status");
    element.textContent = message;
    // Native dialogs sit above the rest of the page, including fixed toasts.
    // Put feedback inside the active dialog so backup/settings errors stay visible.
    const openDialogs = [...document.querySelectorAll("dialog[open]")];
    const activeDialog = openDialogs[openDialogs.length - 1];
    if (activeDialog) {
      element.classList.add("dialog-toast");
      activeDialog.querySelector(".modal-body").prepend(element);
      element.scrollIntoView({ block: "nearest" });
    } else $("toast-region").append(element);
    setTimeout(() => element.remove(), isError ? 7000 : 4500);
  }

  function warning(message) {
    $("storage-warning").textContent = message;
    $("storage-warning").hidden = !message;
  }

  function formError(id, message = "") {
    $(id).textContent = message;
    $(id).hidden = !message;
  }

  function closeDialogs() {
    document.querySelectorAll("dialog[open]").forEach(dialog => dialog.close());
  }

  function showDialog(id) {
    const dialog = $(id);
    if (!dialog.open) dialog.showModal();
  }

  function askConfirmation(title, message, label, action, danger = false) {
    $("confirm-title").textContent = title;
    $("confirm-message").textContent = message;
    $("confirm-accept").textContent = label;
    $("confirm-accept").className = `button ${danger ? "danger" : "primary"}`;
    confirmAction = action;
    showDialog("confirm-dialog");
  }

  // ---------- Storage: only publish a change after validation and a successful write ----------

  function loadState() {
    try {
      lastSavedText = localStorage.getItem(STORAGE_KEY);
      if (lastSavedText) {
        try { state = Ledger.validateState(JSON.parse(lastSavedText)); }
        catch (error) {
          unreadableData = true;
          warning("Your existing saved records could not be read. Data & backup can download a recovery copy. Restore a valid backup or explicitly clear the khata to continue.");
        }
      }
    } catch (error) {
      memoryOnly = true;
      warning("This browser is blocking local storage. You can use the khata during this visit, but download a backup before closing or reloading the page.");
    }
  }

  function cloneState() { return JSON.parse(JSON.stringify(state)); }

  function commit(next, allowRecovery = false) {
    const checked = Ledger.validateState(next);
    if (unreadableData && !allowRecovery) throw new Error("Existing records need recovery. Download a recovery copy or restore a backup in Data & backup first.");
    if (!memoryOnly) {
      const existing = localStorage.getItem(STORAGE_KEY);
      if (existing !== lastSavedText) {
        pendingExternalChange = true;
        throw new Error("The khata changed in another tab. Close this form and reopen it to use the latest records. Your change has not been saved.");
      }
      const serialized = JSON.stringify(checked);
      try { localStorage.setItem(STORAGE_KEY, serialized); }
      catch (error) { throw new Error("This browser could not save the change. Your previous records are unchanged. Download a backup and check available browser storage."); }
      lastSavedText = serialized;
    }
    state = checked;
    unreadableData = false;
    if (!memoryOnly) warning("");
    renderAll();
  }

  function refreshExternalState() {
    if (!pendingExternalChange || document.querySelector("dialog[open]")) return;
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      const checked = saved ? Ledger.validateState(JSON.parse(saved)) : Ledger.emptyState();
      state = checked;
      lastSavedText = saved;
      pendingExternalChange = false;
      unreadableData = false;
      warning("");
      renderAll();
      toast("Loaded the latest records from your other tab.");
    } catch (error) { warning("Another tab changed the saved data, but it could not be read. Your current view has been kept. Use Data & backup to keep a copy."); }
  }

  // ---------- Rendering ----------

  function stat(label, value, foot, symbol) {
    return `<div class="stat-card"><span class="stat-label">${escapeHTML(label)}</span><span class="stat-icon">${icon(symbol)}</span><strong class="stat-value">${escapeHTML(value)}</strong><span class="stat-foot">${escapeHTML(foot)}</span></div>`;
  }

  function categoryHTML(categories) {
    const visible = categories.filter(category => category.amount > 0);
    const total = visible.reduce((sum, category) => sum + category.amount, 0);
    if (!visible.length) return emptyHTML("chart", "A fresh page", "Add an expense to see how your spending is divided.");
    return `<div class="category-list">${visible.map((category, index) => `<div class="category-item"><div class="category-row"><span>${escapeHTML(category.label)}</span><span>${money(category.amount)} <small>(${Math.round(category.amount / total * 100)}%)</small></span></div><div class="category-track" aria-hidden="true"><div class="category-fill tone-${index % 7}" style="width:${category.amount / total * 100}%"></div></div></div>`).join("")}</div>`;
  }

  function settlementHTML() {
    const transfers = Ledger.settlements(state);
    if (!state.members.length) return emptyHTML("users", "Your room starts here", "Add roommates, then record your first shared expense.", "add-member", "Add roommate");
    if (!transfers.length) return emptyHTML("check", "Everyone is settled", "No outstanding balances in your khata.");
    return `<div class="settlement-list">${transfers.map(transfer => `<div class="settlement-card"><div class="settlement-people"><strong>${escapeHTML(memberName(transfer.from))}</strong><span class="helper-text">pays ${escapeHTML(memberName(transfer.to))}</span></div><span class="settlement-amount amount">${money(transfer.amount)}</span><button class="button secondary small" type="button" data-action="settle" data-from="${escapeHTML(transfer.from)}" data-to="${escapeHTML(transfer.to)}" data-amount="${transfer.amount}" aria-label="Record ${escapeHTML(memberName(transfer.from))}'s repayment to ${escapeHTML(memberName(transfer.to))}">Record</button></div>`).join("")}</div>`;
  }

  function renderDashboard() {
    const report = Ledger.monthlyReport(state, thisMonth());
    const allBalances = Ledger.balances(state);
    const outstanding = allBalances.reduce((sum, row) => sum + Math.max(0, row.balance), 0);
    $("welcome-banner").hidden = state.members.length > 0 || unreadableData;
    $("dashboard-period").textContent = `${monthLabel(thisMonth())} · A little clarity for shared living.`;
    $("category-period").textContent = `Spending in ${monthLabel(thisMonth())}`;
    $("dashboard-stats").innerHTML =
      stat("Spent this month", money(report.expenseTotal), `${report.expenseCount} expense${report.expenseCount === 1 ? "" : "s"} recorded`, "wallet") +
      stat("Active roommates", String(state.members.filter(person => person.active).length), `${state.members.length} in your khata, including archived`, "users") +
      stat("Still to settle", money(outstanding), "All-time outstanding balances", "transfer") +
      stat("Repaid this month", money(report.paymentTotal), `${report.paymentCount} repayment${report.paymentCount === 1 ? "" : "s"} recorded`, "check");
    const latest = [...state.expenses].sort(sortRecent).slice(0, 5);
    $("recent-expenses").innerHTML = latest.length ? `<div class="table-wrap"><table class="data-table"><caption class="sr-only">Five most recent expenses</caption><thead><tr><th>Expense</th><th>Paid by</th><th class="numeric">Amount</th></tr></thead><tbody>${latest.map(expense => `<tr><td><span class="cell-title">${escapeHTML(expense.title)}</span><small>${escapeHTML(categoryLabel(expense.category))} · ${dateLabel(expense.date)}</small></td><td>${escapeHTML(memberName(expense.paidBy))}</td><td class="numeric amount">${money(expense.amount)}</td></tr>`).join("")}</tbody></table></div>` : emptyHTML("receipt", "No expenses yet", "Your shared purchases will appear here.", "add-expense", "Add first expense");
    const visibleBalances = allBalances.filter(row => member(row.memberId).active || row.balance !== 0);
    $("dashboard-balances").innerHTML = visibleBalances.length ? `<div class="balance-list">${visibleBalances.map(row => `<div class="balance-row">${personHTML(member(row.memberId))}<span class="balance-amount ${balanceClass(row.balance)}">${money(Math.abs(row.balance))}<small>${balanceLabel(row.balance)}</small></span></div>`).join("")}</div>` : emptyHTML("users", "Meet your roommates", "Add everyone who shares your room's expenses.", "add-member", "Add roommate");
    $("dashboard-categories").innerHTML = categoryHTML(report.categories);
    $("dashboard-settlements").innerHTML = settlementHTML();
  }

  function hasHistory(id) {
    return state.expenses.some(expense => expense.paidBy === id || expense.splits.some(split => split.memberId === id)) || state.payments.some(payment => payment.from === id || payment.to === id);
  }

  function renderMembers() {
    const showArchived = $("show-archived").checked;
    const visible = state.members.filter(person => showArchived || person.active);
    const balances = new Map(Ledger.balances(state).map(row => [row.memberId, row]));
    const activeCount = state.members.filter(person => person.active).length;
    $("member-count").textContent = `${activeCount} active · ${state.members.length - activeCount} archived`;
    $("members-grid").innerHTML = visible.length ? visible.map(person => {
      const row = balances.get(person.id);
      return `<article class="member-card${person.active ? "" : " archived"}"><div class="member-header">${personHTML(person)}<button class="button icon-button" type="button" data-action="edit-member" data-id="${escapeHTML(person.id)}" aria-label="Edit ${escapeHTML(person.name)}">${icon("edit")}</button></div><div class="member-stats"><div><span class="helper-text">Total paid for expenses</span><strong>${money(row.paid)}</strong></div><div><span class="helper-text">Share of expenses</span><strong>${money(row.share)}</strong></div></div><div class="member-balance"><span class="badge ${balanceClass(row.balance)}">${balanceLabel(row.balance)}</span><strong class="amount ${balanceClass(row.balance)}">${money(Math.abs(row.balance))}</strong></div><div class="member-actions"><button class="button ghost small" type="button" data-action="toggle-member" data-id="${escapeHTML(person.id)}">${icon("archive")}${person.active ? "Archive" : "Restore"}</button>${!hasHistory(person.id) ? `<button class="button ghost small" type="button" data-action="delete-member" data-id="${escapeHTML(person.id)}">Remove</button>` : ""}</div></article>`;
    }).join("") : emptyHTML("users", state.members.length ? "No active roommates" : "A room is better together", state.members.length ? "Show archived roommates to restore one, or add someone new." : "Start by adding the people who share your expenses.", "add-member", "Add roommate");
  }

  function sortRecent(a, b) { return b.date.localeCompare(a.date) || (b.createdAt || "").localeCompare(a.createdAt || ""); }

  function filteredExpenses() {
    const query = $("expense-search").value.trim().toLowerCase();
    const month = $("expense-month").value;
    const category = $("expense-category-filter").value;
    const person = $("expense-member-filter").value;
    return state.expenses.filter(expense => {
      const text = [expense.title, categoryLabel(expense.category), memberName(expense.paidBy), ...expense.splits.map(split => memberName(split.memberId))].join(" ").toLowerCase();
      return (!query || text.includes(query)) && (!month || expense.date.startsWith(month)) && (!category || category === expense.category) && (!person || expense.paidBy === person || expense.splits.some(split => split.memberId === person));
    }).sort(sortRecent);
  }

  function rowActions(type, id, title) {
    return `<div class="row-actions"><button class="button icon-button" data-action="edit-${type}" data-id="${escapeHTML(id)}" type="button" aria-label="Edit ${escapeHTML(title)}">${icon("edit")}</button><button class="button icon-button danger" data-action="delete-${type}" data-id="${escapeHTML(id)}" type="button" aria-label="Delete ${escapeHTML(title)}">${icon("trash")}</button></div>`;
  }

  function renderExpenses() {
    const expenses = filteredExpenses();
    $("expense-count").textContent = `${expenses.length} of ${state.expenses.length} expense${state.expenses.length === 1 ? "" : "s"}`;
    $("expense-filtered-total").textContent = money(expenses.reduce((sum, expense) => sum + expense.amount, 0));
    if (!expenses.length) {
      $("expenses-table").innerHTML = state.expenses.length ? emptyHTML("search", "No matching expenses", "Try another search or clear the filters.", "reset-filters", "Clear filters") : emptyHTML("receipt", "Your khata is ready", "Record rent, groceries, mess meals, or anything else you share.", "add-expense", "Add expense");
      return;
    }
    $("expenses-table").innerHTML = `<div class="table-wrap"><table class="data-table"><caption class="sr-only">Shared expenses</caption><thead><tr><th>Date</th><th>Expense</th><th>Paid by</th><th>Split between</th><th class="numeric">Amount</th><th class="numeric">Actions</th></tr></thead><tbody>${expenses.map(expense => `<tr><td class="date">${dateLabel(expense.date)}</td><td><span class="cell-title">${escapeHTML(expense.title)}</span><span class="cell-subtitle">${escapeHTML(categoryLabel(expense.category))}</span></td><td>${escapeHTML(memberName(expense.paidBy))}</td><td><span class="cell-subtitle">${expense.splits.map(split => `${escapeHTML(memberName(split.memberId))}: ${money(split.amount)}`).join("<br>")}</span></td><td class="numeric amount">${money(expense.amount)}</td><td>${rowActions("expense", expense.id, expense.title)}</td></tr>`).join("")}</tbody></table></div>`;
  }

  function renderPayments() {
    $("repayment-settlements").innerHTML = settlementHTML();
    $("payment-count").textContent = `${state.payments.length} repayment${state.payments.length === 1 ? "" : "s"} recorded`;
    $("payments-table").innerHTML = state.payments.length ? `<div class="table-wrap"><table class="data-table"><caption class="sr-only">Repayment history</caption><thead><tr><th>Date</th><th>Paid by</th><th>Received by</th><th>Note</th><th class="numeric">Amount</th><th class="numeric">Actions</th></tr></thead><tbody>${[...state.payments].sort(sortRecent).map(payment => `<tr><td class="date">${dateLabel(payment.date)}</td><td>${escapeHTML(memberName(payment.from))}</td><td>${escapeHTML(memberName(payment.to))}</td><td><span class="cell-subtitle">${escapeHTML(payment.note || "—")}</span></td><td class="numeric amount">${money(payment.amount)}</td><td>${rowActions("payment", payment.id, `repayment from ${memberName(payment.from)}`)}</td></tr>`).join("")}</tbody></table></div>` : emptyHTML("transfer", "No repayments yet", "When someone pays a roommate back, record it here.", "add-payment", "Record repayment");
  }

  function reportData() {
    const month = $("report-month").value;
    return Ledger.monthlyReport(state, validMonth(month) ? month : thisMonth());
  }

  function renderReport() {
    const report = reportData();
    $("report-hostel-name").textContent = state.settings.hostelName;
    $("report-period").textContent = monthLabel(report.month);
    $("report-stats").innerHTML = stat("Shared spending", money(report.expenseTotal), "Expenses dated in this month", "wallet") + stat("Repayments", money(report.paymentTotal), "Transfers dated in this month", "transfer") + stat("Expense entries", String(report.expenseCount), "Rent, groceries, mess, and more", "receipt") + stat("Closing amount to settle", money(report.rows.reduce((sum, row) => sum + Math.max(0, row.closing), 0)), "Includes balances from earlier months", "chart");
    $("report-categories").innerHTML = categoryHTML(report.categories);
    $("report-table").innerHTML = report.rows.length ? `<div class="table-wrap"><table class="data-table report-data"><caption class="sr-only">Monthly roommate statement for ${monthLabel(report.month)}</caption><thead><tr><th>Roommate</th><th class="numeric">Opening</th><th class="numeric">Paid</th><th class="numeric">Share</th><th class="numeric">Sent</th><th class="numeric">Received</th><th class="numeric">Closing</th></tr></thead><tbody>${report.rows.map(row => `<tr><td><span class="cell-title">${escapeHTML(memberName(row.memberId))}</span>${member(row.memberId).active ? "" : "<small>Archived</small>"}</td><td class="numeric amount ${balanceClass(row.opening)}">${money(row.opening, true)}</td><td class="numeric amount">${money(row.paid)}</td><td class="numeric amount">${money(row.share)}</td><td class="numeric amount">${money(row.sent)}</td><td class="numeric amount">${money(row.received)}</td><td class="numeric amount ${balanceClass(row.closing)}">${money(row.closing, true)}</td></tr>`).join("")}</tbody><tfoot><tr><td>Household total</td><td class="numeric amount">Rs 0</td><td class="numeric amount">${money(report.expenseTotal)}</td><td class="numeric amount">${money(report.expenseTotal)}</td><td class="numeric amount">${money(report.paymentTotal)}</td><td class="numeric amount">${money(report.paymentTotal)}</td><td class="numeric amount">Rs 0</td></tr></tfoot></table></div>` : emptyHTML("chart", "No roommates to report on", "Add your roommates to start your monthly statement.");
  }

  function renderDataSummary() {
    $("sidebar-hostel-name").textContent = state.settings.hostelName;
    $("storage-label").textContent = memoryOnly ? "Temporary · download a backup" : unreadableData ? "Recovery needed" : "Saved on this browser";
    $("backup-summary").innerHTML = `<div><strong>${state.members.length}</strong><span>Roommates</span></div><div><strong>${state.expenses.length}</strong><span>Expenses</span></div><div><strong>${state.payments.length}</strong><span>Repayments</span></div>`;
  }

  function refreshMemberFilter() {
    const selected = $("expense-member-filter").value;
    $("expense-member-filter").innerHTML = '<option value="">All roommates</option>' + state.members.map(person => `<option value="${escapeHTML(person.id)}">${escapeHTML(person.name)}${person.active ? "" : " (archived)"}</option>`).join("");
    $("expense-member-filter").value = state.members.some(person => person.id === selected) ? selected : "";
  }

  function renderAll() {
    refreshMemberFilter();
    renderDashboard(); renderMembers(); renderExpenses(); renderPayments(); renderReport(); renderDataSummary();
  }

  function route() {
    const requested = location.hash.slice(1);
    currentView = Object.hasOwn(views, requested) ? requested : "dashboard";
    document.querySelectorAll(".view").forEach(view => { view.hidden = view.id !== `view-${currentView}`; });
    document.querySelectorAll(".nav-link").forEach(link => {
      const active = link.dataset.view === currentView;
      link.classList.toggle("active", active);
      if (active) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
    });
    $("page-title").textContent = views[currentView];
    document.title = `${views[currentView]} · Hostel Khata`;
  }

  // ---------- Roommate, expense, and repayment forms ----------

  function openMember(id = "") {
    const person = id ? member(id) : null;
    if (id && !person) return;
    $("member-form").reset();
    $("member-form").dataset.editId = id;
    $("member-dialog-title").textContent = person ? "Edit roommate" : "Add roommate";
    $("member-name").value = person?.name || "";
    $("member-room").value = person?.room || "";
    formError("member-error");
    showDialog("member-dialog");
  }

  function saveMember(event) {
    event.preventDefault();
    formError("member-error");
    if (!$("member-form").reportValidity()) return;
    try {
      const id = $("member-form").dataset.editId;
      const next = cloneState();
      const details = { name: $("member-name").value.trim(), room: $("member-room").value.trim() };
      if (id) {
        const existing = next.members.find(person => person.id === id);
        if (!existing) throw new Error("This roommate no longer exists. Close the form and try again.");
        Object.assign(existing, details);
      } else next.members.push({ id: uid("member"), ...details, active: true });
      commit(next);
      $("member-dialog").close();
      toast(id ? "Roommate updated." : "Roommate added. You're ready to share expenses.");
    } catch (error) { formError("member-error", error.message); }
  }

  function memberOptions(people, selected = "") {
    return people.map(person => `<option value="${escapeHTML(person.id)}"${person.id === selected ? " selected" : ""}>${escapeHTML(person.name)}${person.room ? ` — ${escapeHTML(person.room)}` : ""}${person.active ? "" : " (archived)"}</option>`).join("");
  }

  function openExpense(id = "") {
    const existing = id ? state.expenses.find(expense => expense.id === id) : null;
    if (id && !existing) return;
    const people = state.members.filter(person => person.active || existing && (existing.paidBy === person.id || existing.splits.some(split => split.memberId === person.id)));
    if (!people.length) {
      toast("Add or restore a roommate before recording an expense.");
      openMember();
      return;
    }
    $("expense-form").reset();
    $("expense-form").dataset.editId = id;
    $("expense-dialog-title").textContent = existing ? "Edit expense" : "Add expense";
    $("expense-title").value = existing?.title || "";
    $("expense-amount").value = existing ? rupees(existing.amount) : "";
    $("expense-date").value = existing?.date || today();
    $("expense-category").value = existing?.category || "groceries";
    $("expense-payer").innerHTML = memberOptions(people, existing?.paidBy || people[0].id);
    const selected = new Set(existing ? existing.splits.map(split => split.memberId) : people.map(person => person.id));
    $("expense-splits").innerHTML = people.map(person => `<label class="checkbox-option"><input type="checkbox" name="split-members" value="${escapeHTML(person.id)}"${selected.has(person.id) ? " checked" : ""}><span>${escapeHTML(person.name)}${person.active ? "" : " (archived)"}</span></label>`).join("");
    formError("expense-error");
    updateSplitPreview();
    showDialog("expense-dialog");
  }

  function selectedSplitIds() {
    return [...$("expense-splits").querySelectorAll('input[type="checkbox"]:checked')].map(input => input.value);
  }

  function updateSplitPreview() {
    try {
      const amount = Ledger.parseMoney($("expense-amount").value);
      if (amount <= 0) throw new Error("Enter a positive amount to preview everyone's share.");
      const splits = Ledger.splitEqually(amount, selectedSplitIds());
      $("split-preview").innerHTML = `<h3>Everyone's share</h3>${splits.map(split => `<div class="split-row"><span>${escapeHTML(memberName(split.memberId))}</span><span>${money(split.amount)}</span></div>`).join("")}<div class="split-row"><strong>Total</strong><strong>${money(amount)}</strong></div>`;
    } catch (error) {
      $("split-preview").textContent = $("expense-amount").value ? error.message : "Enter an amount and choose roommates to preview the split.";
    }
  }

  function saveExpense(event) {
    event.preventDefault();
    formError("expense-error");
    if (!$("expense-form").reportValidity()) return;
    try {
      const amount = Ledger.parseMoney($("expense-amount").value);
      if (amount <= 0) throw new Error("The expense amount must be greater than zero.");
      const id = $("expense-form").dataset.editId;
      const next = cloneState();
      const index = id ? next.expenses.findIndex(expense => expense.id === id) : -1;
      if (id && index < 0) throw new Error("This expense no longer exists. Close the form and try again.");
      const expense = {
        id: id || uid("expense"),
        date: $("expense-date").value,
        title: $("expense-title").value.trim(),
        category: $("expense-category").value,
        amount,
        paidBy: $("expense-payer").value,
        splits: Ledger.splitEqually(amount, selectedSplitIds()),
        createdAt: index >= 0 ? next.expenses[index].createdAt : new Date().toISOString()
      };
      if (index >= 0) next.expenses[index] = expense; else next.expenses.push(expense);
      commit(next);
      $("expense-dialog").close();
      toast(id ? "Expense updated. All balances have been recalculated." : "Expense added and split between your roommates.");
    } catch (error) { formError("expense-error", error.message); }
  }

  function openPayment(id = "", suggestion = null) {
    if (state.members.length < 2) {
      toast("Add at least two roommates before recording a repayment.");
      openMember();
      return;
    }
    const existing = id ? state.payments.find(payment => payment.id === id) : null;
    if (id && !existing) return;
    $("payment-form").reset();
    $("payment-form").dataset.editId = id;
    $("payment-dialog-title").textContent = existing ? "Edit repayment" : "Record repayment";
    const firstSuggestion = suggestion || Ledger.settlements(state)[0];
    const from = existing?.from || firstSuggestion?.from || state.members[0].id;
    const to = existing?.to || firstSuggestion?.to || state.members.find(person => person.id !== from).id;
    $("payment-from").innerHTML = memberOptions(state.members, from);
    $("payment-to").innerHTML = memberOptions(state.members, to);
    $("payment-amount").value = existing ? rupees(existing.amount) : suggestion ? rupees(suggestion.amount) : "";
    $("payment-date").value = existing?.date || today();
    $("payment-note").value = existing?.note || "";
    formError("payment-error");
    showDialog("payment-dialog");
  }

  function savePayment(event) {
    event.preventDefault();
    formError("payment-error");
    if (!$("payment-form").reportValidity()) return;
    try {
      const amount = Ledger.parseMoney($("payment-amount").value);
      if (amount <= 0) throw new Error("The repayment amount must be greater than zero.");
      if ($("payment-from").value === $("payment-to").value) throw new Error("Choose two different roommates for a repayment.");
      const id = $("payment-form").dataset.editId;
      const next = cloneState();
      const index = id ? next.payments.findIndex(payment => payment.id === id) : -1;
      if (id && index < 0) throw new Error("This repayment no longer exists. Close the form and try again.");
      const payment = {
        id: id || uid("payment"), date: $("payment-date").value,
        from: $("payment-from").value, to: $("payment-to").value,
        amount, note: $("payment-note").value.trim(),
        createdAt: index >= 0 ? next.payments[index].createdAt : new Date().toISOString()
      };
      if (index >= 0) next.payments[index] = payment; else next.payments.push(payment);
      commit(next);
      $("payment-dialog").close();
      toast(id ? "Repayment updated." : "Repayment recorded. Balances are up to date.");
    } catch (error) { formError("payment-error", error.message); }
  }

  function toggleMember(id) {
    const person = member(id);
    if (!person) return;
    const change = () => {
      const next = cloneState();
      const saved = next.members.find(item => item.id === id);
      saved.active = !saved.active;
      commit(next);
      toast(saved.active ? "Roommate restored." : "Roommate archived. Their history is preserved.");
    };
    if (person.active) askConfirmation("Archive roommate?", `${person.name} will be excluded from new expenses. Existing expenses, repayments, and balances will stay unchanged.`, "Archive roommate", change);
    else change();
  }

  function deleteRecord(type, id) {
    if (type === "member") {
      const person = member(id);
      if (!person) return;
      if (hasHistory(id)) throw new Error("This roommate has transaction history. Archive them to preserve those records.");
      askConfirmation("Remove roommate?", `Remove ${person.name} from the khata? They have no expenses or repayments.`, "Remove roommate", () => {
        const next = cloneState(); next.members = next.members.filter(item => item.id !== id); commit(next); toast("Roommate removed.");
      }, true);
      return;
    }
    const key = type === "expense" ? "expenses" : "payments";
    const record = state[key].find(item => item.id === id);
    if (!record) return;
    askConfirmation(`Delete ${type === "expense" ? "expense" : "repayment"}?`, `This removes ${type === "expense" ? record.title : "the repayment"} (${money(record.amount)}). Roommate balances and monthly reports will be recalculated.`, "Delete record", () => {
      const next = cloneState(); next[key] = next[key].filter(item => item.id !== id); commit(next); toast("Record deleted and balances recalculated.");
    }, true);
  }

  // ---------- Backups and spreadsheet exports ----------

  function download(filename, content, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.hidden = true;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 20000);
  }

  function backup() {
    if (unreadableData && lastSavedText) {
      download(`hostel-khata-recovery-${today()}.json`, lastSavedText, "application/json");
      toast("Recovery copy downloaded. It contains the original unreadable records.");
      return;
    }
    const backupData = { app: "Hostel Khata", exportedAt: new Date().toISOString(), data: state };
    download(`hostel-khata-backup-${today()}.json`, JSON.stringify(backupData, null, 2), "application/json");
    toast("Backup downloaded. Keep it somewhere safe.");
  }

  async function importBackup(event) {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error("Choose a backup smaller than 10 MB.");
      const raw = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
      const candidate = Ledger.validateState(raw && raw.app === "Hostel Khata" ? raw.data : raw);
      askConfirmation("Restore this backup?", `${candidate.settings.hostelName}: ${candidate.members.length} roommates, ${candidate.expenses.length} expenses, and ${candidate.payments.length} repayments. This will replace the khata in this browser. Download your current backup first if you want to keep it.`, "Restore backup", () => {
        commit(candidate, true);
        resetFilters();
        closeDialogs();
        toast("Backup restored successfully.");
      });
    } catch (error) {
      toast(error instanceof SyntaxError ? "This file is not valid JSON. Choose a Hostel Khata backup." : error.message, true);
    }
  }

  // Protect text cells from being interpreted as spreadsheet formulas.
  function csvCell(value) {
    let text = String(value ?? "");
    if (typeof value === "string" && /^[\s]*[=+\-@]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }

  function exportCSV(filename, rows) {
    download(filename, "\uFEFF" + rows.map(row => row.map(csvCell).join(",")).join("\r\n"), "text/csv;charset=utf-8");
  }

  function exportExpenses() {
    const expenses = filteredExpenses();
    if (!expenses.length) return toast("There are no expenses to export with these filters.");
    const rows = [["Expense ID", "Date", "Description", "Category", "Paid by", "Expense total (PKR, repeated)", "Participant", "Participant share (PKR)"]];
    expenses.forEach(expense => expense.splits.forEach(split => rows.push([
      expense.id, expense.date, expense.title, categoryLabel(expense.category), memberName(expense.paidBy),
      expense.amount / 100, memberName(split.memberId), split.amount / 100
    ])));
    exportCSV(`hostel-khata-expenses-${today()}.csv`, rows);
    toast("Expense CSV downloaded. Each row represents one roommate's share.");
  }

  function exportPayments() {
    if (!state.payments.length) return toast("Record a repayment before exporting repayment history.");
    const rows = [["Repayment ID", "Date", "Paid by", "Received by", "Amount (PKR)", "Note"]];
    [...state.payments].sort(sortRecent).forEach(payment => rows.push([payment.id, payment.date, memberName(payment.from), memberName(payment.to), payment.amount / 100, payment.note]));
    exportCSV(`hostel-khata-repayments-${today()}.csv`, rows);
    toast("Repayment CSV downloaded.");
  }

  function exportReport() {
    const report = reportData();
    const rows = [["Hostel", state.settings.hostelName], ["Month", report.month], ["Currency", "PKR"], [], ["Roommate", "Opening balance", "Expenses paid", "Expense share", "Repayments sent", "Repayments received", "Closing balance"]];
    report.rows.forEach(row => rows.push([memberName(row.memberId), row.opening / 100, row.paid / 100, row.share / 100, row.sent / 100, row.received / 100, row.closing / 100]));
    rows.push(["Household total", 0, report.expenseTotal / 100, report.expenseTotal / 100, report.paymentTotal / 100, report.paymentTotal / 100, 0]);
    exportCSV(`hostel-khata-report-${report.month}.csv`, rows);
    toast("Monthly report CSV downloaded.");
  }

  // ---------- Sample data and workspace actions ----------

  function makeSampleState() {
    const sample = Ledger.emptyState();
    sample.settings.hostelName = "Room 204 · Sample";
    sample.members = ["Ali", "Bilal", "Hassan", "Usman"].map((name, index) => ({ id: `sample-member-${index + 1}`, name, room: "Room 204", active: true }));
    const ids = sample.members.map(person => person.id);
    const current = new Date();
    const dateFor = day => `${thisMonth()}-${String(Math.min(day, current.getDate())).padStart(2, "0")}`;
    const previous = new Date(current.getFullYear(), current.getMonth() - 1, 25);
    const previousDate = `${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, "0")}-25`;
    const add = (title, category, amount, paidBy, people, date) => sample.expenses.push({
      id: `sample-expense-${sample.expenses.length + 1}`, title, category,
      amount, paidBy, splits: Ledger.splitEqually(amount, people), date,
      createdAt: `${date}T09:00:00.000Z`
    });
    add("Previous month's shared rent", "rent", 400000, ids[2], ids, previousDate);
    add("Weekly groceries", "groceries", 660000, ids[0], ids, dateFor(2));
    add("Mess contribution", "mess", 320000, ids[1], ids, dateFor(4));
    add("Electricity & internet", "utilities", 210000, ids[2], ids, dateFor(7));
    add("Shared rickshaw ride", "transport", 70000, ids[3], [ids[1], ids[3]], dateFor(9));
    add("Drinking water refill", "groceries", 120000, ids[0], ids, dateFor(12));
    sample.payments.push({ id: "sample-payment-1", date: dateFor(12), from: ids[1], to: ids[0], amount: 60000, note: "Cash repayment", createdAt: `${dateFor(12)}T12:00:00.000Z` });
    return sample;
  }

  function loadDemo() {
    const apply = () => {
      commit(makeSampleState(), true);
      resetFilters();
      $("report-month").value = thisMonth();
      renderReport();
      closeDialogs();
      location.hash = "dashboard";
      toast("Sample khata loaded. Explore the pages or edit any entry.");
    };
    if (unreadableData || state.members.length || state.expenses.length || state.payments.length) {
      askConfirmation("Replace this khata with sample data?", "Your current records will be replaced by four sample roommates and their transactions. Download a backup first if you want to keep your existing khata.", "Load sample data", apply);
    } else apply();
  }

  function resetKhata() {
    askConfirmation("Clear all records?", "This removes all roommates, expenses, repayments, and the hostel name from this browser. Download a backup first if you want to keep them.", "Clear all records", () => {
      commit(Ledger.emptyState(), true);
      resetFilters();
      $("show-archived").checked = false;
      $("report-month").value = thisMonth();
      renderAll();
      closeDialogs();
      location.hash = "dashboard";
      toast("Your khata is clear. Add roommates to start again.");
    }, true);
  }

  function resetFilters() {
    ["expense-search", "expense-month", "expense-category-filter", "expense-member-filter"].forEach(id => { $(id).value = ""; });
    renderExpenses();
  }

  function openData() {
    $("hostel-name").value = state.settings.hostelName;
    renderDataSummary();
    showDialog("data-dialog");
  }

  function handleAction(button) {
    const { action, id } = button.dataset;
    switch (action) {
      case "add-member": return openMember();
      case "edit-member": return openMember(id);
      case "toggle-member": return toggleMember(id);
      case "delete-member": return deleteRecord("member", id);
      case "add-expense": return openExpense();
      case "edit-expense": return openExpense(id);
      case "delete-expense": return deleteRecord("expense", id);
      case "add-payment": return openPayment();
      case "edit-payment": return openPayment(id);
      case "delete-payment": return deleteRecord("payment", id);
      case "settle": return openPayment("", { from: button.dataset.from, to: button.dataset.to, amount: Number(button.dataset.amount) });
      case "select-all-splits":
        $("expense-splits").querySelectorAll("input").forEach(input => { input.checked = true; });
        return updateSplitPreview();
      case "reset-filters": return resetFilters();
      case "open-data": return openData();
      case "backup": return backup();
      case "import": return $("import-file").click();
      case "export-expenses": return exportExpenses();
      case "export-payments": return exportPayments();
      case "export-report": return exportReport();
      case "load-demo": return loadDemo();
      case "reset": return resetKhata();
      case "print-report": renderReport(); return window.print();
      default: return undefined;
    }
  }

  // ---------- Startup and event listeners ----------

  function start() {
    loadState();
    $("today-label").textContent = new Date().toLocaleDateString("en-PK", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    const options = Ledger.CATEGORIES.map(category => `<option value="${category.id}">${escapeHTML(category.label)}</option>`).join("");
    $("expense-category").innerHTML = options;
    $("expense-category-filter").innerHTML = '<option value="">All categories</option>' + options;
    $("report-month").value = thisMonth();
    ["expense-month", "report-month"].forEach(id => { $(id).min = "1900-01"; $(id).max = "2100-12"; });

    $("member-form").addEventListener("submit", saveMember);
    $("expense-form").addEventListener("submit", saveExpense);
    $("payment-form").addEventListener("submit", savePayment);
    $("expense-amount").addEventListener("input", updateSplitPreview);
    $("expense-splits").addEventListener("change", updateSplitPreview);
    $("show-archived").addEventListener("change", renderMembers);
    $("expense-search").addEventListener("input", renderExpenses);
    ["expense-month", "expense-category-filter", "expense-member-filter"].forEach(id => $(id).addEventListener("change", renderExpenses));
    $("report-month").addEventListener("change", () => {
      if (!validMonth($("report-month").value)) {
        $("report-month").value = thisMonth();
        toast("Choose a month between January 1900 and December 2100.", true);
      }
      renderReport();
    });
    $("import-file").addEventListener("change", importBackup);
    $("settings-form").addEventListener("submit", event => {
      event.preventDefault();
      try {
        const next = cloneState();
        next.settings.hostelName = $("hostel-name").value.trim();
        commit(next);
        toast("Hostel name updated.");
      } catch (error) { toast(error.message, true); }
    });

    document.addEventListener("click", event => {
      const closeButton = event.target.closest("[data-close]");
      if (closeButton) return closeButton.closest("dialog").close();
      const button = event.target.closest("[data-action]");
      if (button && !button.disabled) {
        try { handleAction(button); }
        catch (error) { toast(error.message, true); }
      }
    });
    $("confirm-accept").addEventListener("click", () => {
      const action = confirmAction;
      confirmAction = null;
      $("confirm-dialog").close();
      try { if (action) action(); }
      catch (error) { toast(error.message, true); }
    });
    $("confirm-dialog").addEventListener("close", () => { confirmAction = null; });
    document.querySelectorAll("dialog").forEach(dialog => dialog.addEventListener("close", refreshExternalState));
    window.addEventListener("hashchange", route);
    window.addEventListener("storage", event => {
      if (memoryOnly || event.key !== STORAGE_KEY && event.key !== null) return;
      pendingExternalChange = true;
      if (document.querySelector("dialog[open]")) warning("Your khata changed in another tab. Close open forms to load those changes before making another edit.");
      else refreshExternalState();
    });
    renderAll();
    route();
  }

  start();
})();
