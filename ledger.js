/*
 * Hostel Khata — accounting functions.
 *
 * Every amount is an INTEGER number of paise: Rs 12.50 = 1250 paise.
 * Keeping calculations in paise prevents decimal rounding errors.
 * This file works in a browser and in Node.js, without any packages.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.KhataLedger = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const MAX_AMOUNT = 100000000000;
  const MAX_MEMBERS = 100;
  const MAX_RECORDS = 10000;
  const CATEGORIES = Object.freeze([
    { id: "groceries", label: "Groceries" },
    { id: "mess", label: "Mess & meals" },
    { id: "rent", label: "Rent" },
    { id: "utilities", label: "Utilities" },
    { id: "cleaning", label: "Cleaning" },
    { id: "transport", label: "Transport" },
    { id: "other", label: "Other" }
  ].map(Object.freeze));

  function emptyState() {
    return {
      schemaVersion: 1,
      settings: { hostelName: "My Hostel", currency: "PKR" },
      members: [],
      expenses: [],
      payments: []
    };
  }

  function fail(message) {
    throw new Error(message);
  }

  function safeAdd(a, b) {
    const total = a + b;
    if (!Number.isSafeInteger(total)) fail("The total amount is too large to calculate safely.");
    return total;
  }

  // Turn a typed rupee amount into paise without multiplying a decimal float.
  function parseMoney(value) {
    if (typeof value !== "string" && typeof value !== "number") {
      fail("Enter an amount using numbers, for example 1250.50.");
    }
    const text = String(value).trim();
    if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(text)) {
      fail("Enter a non-negative amount with no more than two decimal places.");
    }
    const parts = text.split(".");
    const rupees = Number(parts[0] || "0");
    const paise = Number((parts[1] || "").padEnd(2, "0"));
    const amount = rupees * 100 + paise;
    if (!Number.isSafeInteger(amount) || amount > MAX_AMOUNT) {
      fail("That amount is too large. The maximum is Rs 1,000,000,000.");
    }
    return amount;
  }

  function isValidDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split("-").map(Number);
    if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1) return false;
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  }

  function validAmount(value, label, allowZero) {
    if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1) || value > MAX_AMOUNT) {
      fail(label + " must be a valid " + (allowZero ? "non-negative" : "positive") + " amount in paise.");
    }
    return value;
  }

  // Any leftover paise go to the first selected members, in selection order.
  // Example: 100 paise / 3 people = [34, 33, 33], never 99 or 101 paise.
  function splitEqually(amount, memberIds) {
    validAmount(amount, "Expense amount", false);
    if (!Array.isArray(memberIds) || memberIds.length === 0 || memberIds.length > MAX_MEMBERS) {
      fail("Select at least one roommate to share this expense.");
    }
    if (memberIds.some(id => typeof id !== "string" || !id.trim() || id.length > 80)) {
      fail("The selected roommates contain an invalid identifier.");
    }
    if (new Set(memberIds).size !== memberIds.length) fail("A roommate cannot appear twice in the same split.");
    const base = Math.floor(amount / memberIds.length);
    const remainder = amount % memberIds.length;
    return memberIds.map((memberId, index) => ({ memberId, amount: base + (index < remainder ? 1 : 0) }));
  }

  function object(value, label) {
    if (!value || typeof value !== "object" || Array.isArray(value)) fail(label + " must be an object.");
    return value;
  }

  function string(value, label, maxLength, allowEmpty) {
    if (typeof value !== "string") fail(label + " must be text.");
    const clean = value.trim();
    if ((!allowEmpty && !clean) || clean.length > maxLength) {
      fail(label + " must contain " + (allowEmpty ? "at most " : "1 to ") + maxLength + " characters.");
    }
    return clean;
  }

  function array(value, label, limit) {
    if (!Array.isArray(value)) fail(label + " must be a list.");
    if (value.length > limit) fail(label + " contains too many records (maximum " + limit + ").");
    return value;
  }

  function date(value, label) {
    if (!isValidDate(value)) fail(label + " must be a valid date between 1900 and 2100.");
    return value;
  }

  function uniqueId(value, label, ids) {
    const id = string(value, label, 80, false);
    if (ids.has(id)) fail(label + " is duplicated.");
    ids.add(id);
    return id;
  }

  function reference(value, label, members) {
    const id = string(value, label, 80, false);
    if (!members.has(id)) fail(label + " refers to a roommate who does not exist.");
    return id;
  }

  function timestamp(value) {
    if (value === undefined || value === "") return "";
    const clean = string(value, "Creation timestamp", 64, false);
    const parsed = new Date(clean);
    if (!Number.isFinite(parsed.getTime())) fail("A creation timestamp is invalid.");
    return parsed.toISOString();
  }

  // Check imported data completely before replacing anything in local storage.
  // Return a new object containing only the fields our application understands.
  function validateState(raw) {
    object(raw, "Backup");
    if (raw.schemaVersion !== 1) fail("This backup uses an unsupported data version.");
    const settings = object(raw.settings, "Settings");
    if (settings.currency !== "PKR") fail("This website supports PKR amounts only.");
    const state = emptyState();
    state.settings.hostelName = string(settings.hostelName, "Hostel name", 60, false);

    const memberIds = new Set();
    state.members = array(raw.members, "Roommates", MAX_MEMBERS).map((item, index) => {
      object(item, "Roommate " + (index + 1));
      if (typeof item.active !== "boolean") fail("Each roommate must have a true or false active status.");
      return {
        id: uniqueId(item.id, "Roommate ID", memberIds),
        name: string(item.name, "Roommate name", 60, false),
        room: string(item.room === undefined ? "" : item.room, "Room number", 40, true),
        active: item.active
      };
    });

    const expenseIds = new Set();
    const categories = new Set(CATEGORIES.map(category => category.id));
    let monetaryVolume = 0;
    state.expenses = array(raw.expenses, "Expenses", MAX_RECORDS).map((item, index) => {
      object(item, "Expense " + (index + 1));
      if (!categories.has(item.category)) fail("An expense has an unknown category.");
      const amount = validAmount(item.amount, "Expense amount", false);
      const splitIds = new Set();
      const splits = array(item.splits, "Expense splits", MAX_MEMBERS).map(split => {
        object(split, "Expense split");
        const memberId = reference(split.memberId, "Split roommate", memberIds);
        if (splitIds.has(memberId)) fail("An expense includes the same roommate more than once.");
        splitIds.add(memberId);
        return { memberId, amount: validAmount(split.amount, "Split amount", true) };
      });
      if (!splits.length) fail("Every expense must be shared by at least one roommate.");
      const splitTotal = splits.reduce((total, split) => safeAdd(total, split.amount), 0);
      if (splitTotal !== amount) fail("An expense's shares do not add up to its total amount.");
      monetaryVolume = safeAdd(monetaryVolume, amount);
      return {
        id: uniqueId(item.id, "Expense ID", expenseIds),
        date: date(item.date, "Expense date"),
        title: string(item.title, "Expense description", 120, false),
        category: item.category,
        amount,
        paidBy: reference(item.paidBy, "Expense payer", memberIds),
        splits,
        createdAt: timestamp(item.createdAt)
      };
    });

    const paymentIds = new Set();
    state.payments = array(raw.payments, "Repayments", MAX_RECORDS).map((item, index) => {
      object(item, "Repayment " + (index + 1));
      const from = reference(item.from, "Repayment sender", memberIds);
      const to = reference(item.to, "Repayment receiver", memberIds);
      if (from === to) fail("A roommate cannot make a repayment to themselves.");
      const amount = validAmount(item.amount, "Repayment amount", false);
      monetaryVolume = safeAdd(monetaryVolume, amount);
      return {
        id: uniqueId(item.id, "Repayment ID", paymentIds),
        date: date(item.date, "Repayment date"),
        from,
        to,
        amount,
        note: string(item.note === undefined ? "" : item.note, "Repayment note", 240, true),
        createdAt: timestamp(item.createdAt)
      };
    });
    if (!Number.isSafeInteger(monetaryVolume * 2)) fail("The backup's combined amounts are too large.");
    return state;
  }

  function matchesDates(value, options) {
    return (!options.before || value < options.before) && (!options.through || value <= options.through);
  }

  function balances(state, options) {
    const range = options || {};
    if (range.before !== undefined) date(range.before, "Start date");
    if (range.through !== undefined) date(range.through, "End date");
    const rows = state.members.map(member => ({ memberId: member.id, paid: 0, share: 0, sent: 0, received: 0, balance: 0 }));
    const byId = new Map(rows.map(row => [row.memberId, row]));
    state.expenses.forEach(expense => {
      if (!matchesDates(expense.date, range)) return;
      const payer = byId.get(expense.paidBy);
      if (!payer) fail("An expense payer is missing from the roommate list.");
      payer.paid = safeAdd(payer.paid, expense.amount);
      expense.splits.forEach(split => {
        const participant = byId.get(split.memberId);
        if (!participant) fail("An expense participant is missing from the roommate list.");
        participant.share = safeAdd(participant.share, split.amount);
      });
    });
    state.payments.forEach(payment => {
      if (!matchesDates(payment.date, range)) return;
      const sender = byId.get(payment.from);
      const receiver = byId.get(payment.to);
      if (!sender || !receiver) fail("A repayment roommate is missing from the roommate list.");
      sender.sent = safeAdd(sender.sent, payment.amount);
      receiver.received = safeAdd(receiver.received, payment.amount);
    });
    rows.forEach(row => {
      // Positive: should receive money. Negative: still owes money.
      row.balance = safeAdd(safeAdd(row.paid, -row.share), safeAdd(row.sent, -row.received));
    });
    return rows;
  }

  // One simple settlement plan. It is not a record of a payment already made.
  function settlements(state) {
    const rows = balances(state);
    const debtors = rows.filter(row => row.balance < 0).map(row => ({ id: row.memberId, amount: -row.balance }));
    const creditors = rows.filter(row => row.balance > 0).map(row => ({ id: row.memberId, amount: row.balance }));
    const byAmount = (a, b) => b.amount - a.amount || a.id.localeCompare(b.id);
    debtors.sort(byAmount);
    creditors.sort(byAmount);
    const result = [];
    let debtorIndex = 0;
    let creditorIndex = 0;
    while (debtorIndex < debtors.length && creditorIndex < creditors.length) {
      const debtor = debtors[debtorIndex];
      const creditor = creditors[creditorIndex];
      const amount = Math.min(debtor.amount, creditor.amount);
      result.push({ from: debtor.id, to: creditor.id, amount });
      debtor.amount -= amount;
      creditor.amount -= amount;
      if (debtor.amount === 0) debtorIndex += 1;
      if (creditor.amount === 0) creditorIndex += 1;
    }
    if (debtorIndex !== debtors.length || creditorIndex !== creditors.length) {
      fail("The balances do not add up to zero. Check the expense shares.");
    }
    return result;
  }

  function monthlyReport(state, month) {
    if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) fail("Choose a valid month.");
    const firstDay = month + "-01";
    date(firstDay, "Report month");
    const [year, monthNumber] = month.split("-").map(Number);
    const lastDayNumber = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    const lastDay = month + "-" + lastDayNumber;
    const openingRows = balances(state, { before: firstDay });
    const closingRows = balances(state, { through: lastDay });
    const openingById = new Map(openingRows.map(row => [row.memberId, row]));
    const expenses = state.expenses.filter(item => item.date >= firstDay && item.date <= lastDay);
    const payments = state.payments.filter(item => item.date >= firstDay && item.date <= lastDay);
    return {
      month,
      expenseTotal: expenses.reduce((total, expense) => safeAdd(total, expense.amount), 0),
      paymentTotal: payments.reduce((total, payment) => safeAdd(total, payment.amount), 0),
      expenseCount: expenses.length,
      paymentCount: payments.length,
      rows: closingRows.map(closing => {
        const opening = openingById.get(closing.memberId);
        return {
          memberId: closing.memberId,
          opening: opening.balance,
          paid: closing.paid - opening.paid,
          share: closing.share - opening.share,
          sent: closing.sent - opening.sent,
          received: closing.received - opening.received,
          closing: closing.balance
        };
      }),
      categories: CATEGORIES.map(category => ({
        id: category.id,
        label: category.label,
        amount: expenses.filter(expense => expense.category === category.id).reduce((total, expense) => safeAdd(total, expense.amount), 0)
      }))
    };
  }

  return Object.freeze({
    CATEGORIES,
    MAX_AMOUNT,
    emptyState,
    parseMoney,
    isValidDate,
    splitEqually,
    validateState,
    balances,
    settlements,
    monthlyReport
  });
});
