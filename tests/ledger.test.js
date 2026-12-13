"use strict";

// Run with: node --test tests/ledger.test.js
// Node is needed only for these developer tests, not to use the website.
const test = require("node:test");
const assert = require("node:assert/strict");
const Ledger = require("../ledger.js");

function household() {
  const state = Ledger.emptyState();
  state.members = [
    { id: "ali", name: "Ali", room: "A-12", active: true },
    { id: "bilal", name: "Bilal", room: "A-12", active: true },
    { id: "hamza", name: "Hamza", room: "A-12", active: true }
  ];
  return state;
}

function addExpense(state, id, amount, paidBy, participants, date = "2026-12-05", category = "groceries") {
  state.expenses.push({
    id, date, title: "Shared shopping", category, amount, paidBy,
    splits: Ledger.splitEqually(amount, participants),
    createdAt: "2026-12-05T10:00:00.000Z"
  });
}

function addPayment(state, id, amount, from, to, date = "2026-12-10") {
  state.payments.push({ id, date, amount, from, to, note: "Paid in cash", createdAt: "" });
}

function net(state) {
  return Object.fromEntries(Ledger.balances(state).map(row => [row.memberId, row.balance]));
}

test("money input becomes exact paise, including small decimals and the maximum", () => {
  const examples = [
    ["0", 0], ["0.01", 1], [".50", 50], ["1.", 100],
    [" 1250.50 ", 125050], ["00012.30", 1230], ["0.29", 29],
    [17, 1700], ["1000000000.00", Ledger.MAX_AMOUNT]
  ];
  for (const [input, result] of examples) assert.equal(Ledger.parseMoney(input), result);
});

test("money input rejects malformed, negative, overly precise, and oversized values", () => {
  for (const input of ["", " ", "-1", "-0", "1,000", "1.001", "1e3", "NaN", "Infinity", "1.2.3", "1000000000.01", "99999999999999999999999999", null, undefined, {}, true]) {
    assert.throws(() => Ledger.parseMoney(input), Error, String(input));
  }
});

test("equal splitting allocates every paise exactly once in participant order", () => {
  assert.deepEqual(Ledger.splitEqually(100, ["ali", "bilal", "hamza"]), [
    { memberId: "ali", amount: 34 }, { memberId: "bilal", amount: 33 }, { memberId: "hamza", amount: 33 }
  ]);
  assert.deepEqual(Ledger.splitEqually(1, ["ali", "bilal", "hamza"]), [
    { memberId: "ali", amount: 1 }, { memberId: "bilal", amount: 0 }, { memberId: "hamza", amount: 0 }
  ]);
  assert.deepEqual(Ledger.splitEqually(12501, ["ali"]), [{ memberId: "ali", amount: 12501 }]);
});

test("invalid split requests fail before creating misleading shares", () => {
  assert.throws(() => Ledger.splitEqually(100, []));
  assert.throws(() => Ledger.splitEqually(100, ["ali", "ali"]));
  assert.throws(() => Ledger.splitEqually(100, [""]));
  assert.throws(() => Ledger.splitEqually(0, ["ali"]));
  assert.throws(() => Ledger.splitEqually(2.5, ["ali"]));
  assert.throws(() => Ledger.splitEqually(100, Array.from({ length: 101 }, (_, i) => String(i))));
});

test("multiple payers produce the expected balances and a conserving settlement plan", () => {
  const state = household();
  const all = state.members.map(member => member.id);
  addExpense(state, "e1", 300000, "ali", all);
  addExpense(state, "e2", 150000, "bilal", all, "2026-12-06", "utilities");
  addExpense(state, "e3", 150000, "hamza", all, "2026-12-07", "rent");
  assert.deepEqual(net(state), { ali: 100000, bilal: -50000, hamza: -50000 });
  assert.deepEqual(Ledger.settlements(state), [
    { from: "bilal", to: "ali", amount: 50000 },
    { from: "hamza", to: "ali", amount: 50000 }
  ]);
  assert.equal(Ledger.balances(state).reduce((total, row) => total + row.balance, 0), 0);
});

test("a partial repayment reduces both debts and a full repayment settles the group", () => {
  const state = household();
  addExpense(state, "e1", 60000, "ali", ["ali", "bilal", "hamza"]);
  addPayment(state, "p1", 5000, "bilal", "ali");
  assert.deepEqual(net(state), { ali: 35000, bilal: -15000, hamza: -20000 });
  addPayment(state, "p2", 15000, "bilal", "ali");
  addPayment(state, "p3", 20000, "hamza", "ali");
  assert.deepEqual(net(state), { ali: 0, bilal: 0, hamza: 0 });
  assert.deepEqual(Ledger.settlements(state), []);
});

test("someone can pay for an expense without taking a share", () => {
  const state = household();
  addExpense(state, "e1", 30000, "ali", ["bilal", "hamza"]);
  assert.deepEqual(net(state), { ali: 30000, bilal: -15000, hamza: -15000 });
});

test("an overpayment is preserved accurately as credit instead of being silently lost", () => {
  const state = household();
  addExpense(state, "e1", 20000, "ali", ["ali", "bilal"]);
  addPayment(state, "p1", 30000, "bilal", "ali");
  const validated = Ledger.validateState(state);
  assert.deepEqual(net(validated), { ali: -20000, bilal: 20000, hamza: 0 });
  assert.deepEqual(Ledger.settlements(validated), [{ from: "ali", to: "bilal", amount: 20000 }]);
});

test("archived roommates remain in historical calculations and settlements", () => {
  const state = household();
  addExpense(state, "e1", 100, "ali", ["ali", "bilal", "hamza"]);
  state.members.forEach(member => { member.active = false; });
  const validated = Ledger.validateState(state);
  assert.deepEqual(net(validated), { ali: 66, bilal: -33, hamza: -33 });
  assert.equal(Ledger.settlements(validated).length, 2);
});

test("date ranges use an exclusive before and inclusive through boundary", () => {
  const state = household();
  addExpense(state, "nov", 20000, "ali", ["ali", "bilal"], "2026-11-30");
  addPayment(state, "dec", 3000, "bilal", "ali", "2026-12-01");
  assert.equal(Ledger.balances(state, { before: "2026-12-01" })[0].balance, 10000);
  assert.equal(Ledger.balances(state, { through: "2026-12-01" })[0].balance, 7000);
  assert.throws(() => Ledger.balances(state, { through: "2026-02-30" }));
});

test("monthly reports carry earlier balances and exclude following months", () => {
  const state = household();
  addExpense(state, "nov", 30000, "ali", ["ali", "bilal", "hamza"], "2026-11-30", "rent");
  addExpense(state, "dec", 9000, "hamza", ["ali", "hamza"], "2026-12-31", "utilities");
  addPayment(state, "pdec", 5000, "bilal", "ali", "2026-12-10");
  addExpense(state, "jan", 900000, "hamza", ["ali", "bilal", "hamza"], "2027-01-01", "mess");
  const report = Ledger.monthlyReport(state, "2026-12");
  assert.equal(report.expenseTotal, 9000);
  assert.equal(report.paymentTotal, 5000);
  assert.equal(report.expenseCount, 1);
  assert.equal(report.paymentCount, 1);
  assert.deepEqual(report.rows, [
    { memberId: "ali", opening: 20000, paid: 0, share: 4500, sent: 0, received: 5000, closing: 10500 },
    { memberId: "bilal", opening: -10000, paid: 0, share: 0, sent: 5000, received: 0, closing: -5000 },
    { memberId: "hamza", opening: -10000, paid: 9000, share: 4500, sent: 0, received: 0, closing: -5500 }
  ]);
  assert.equal(report.categories.find(category => category.id === "utilities").amount, 9000);
  assert.equal(report.categories.find(category => category.id === "rent").amount, 0);
  assert.equal(report.categories.reduce((sum, category) => sum + category.amount, 0), report.expenseTotal);
  for (const row of report.rows) {
    assert.equal(row.closing, row.opening + row.paid - row.share + row.sent - row.received);
  }
});

test("calendar validation handles leap years and report year boundaries", () => {
  assert.equal(Ledger.isValidDate("2024-02-29"), true);
  for (const value of ["2026-02-29", "2026-04-31", "2026-2-01", "1899-12-31", "2101-01-01", "2026-00-05", "2026-01-00"]) {
    assert.equal(Ledger.isValidDate(value), false, value);
  }
  const state = household();
  addExpense(state, "leap", 200, "ali", ["ali", "bilal"], "2024-02-29");
  assert.equal(Ledger.monthlyReport(state, "2024-02").expenseTotal, 200);
  assert.equal(Ledger.monthlyReport(state, "2024-03").rows[0].opening, 100);
  for (const value of ["2026-00", "2026-13", "2026-1", "1899-12", "2101-01", null]) {
    assert.throws(() => Ledger.monthlyReport(state, value));
  }
});

test("empty data is valid and produces empty balances and a zero report", () => {
  const state = Ledger.validateState(Ledger.emptyState());
  assert.deepEqual(Ledger.balances(state), []);
  assert.deepEqual(Ledger.settlements(state), []);
  assert.equal(Ledger.monthlyReport(state, "2026-12").expenseTotal, 0);
});

test("import validation copies data, trims names, drops unknown fields, and preserves literal text", () => {
  const raw = household();
  raw.settings.hostelName = "  Cedar Hostel  ";
  raw.members[0].name = "  <script>alert('x')</script>  ";
  raw.members[0].unknown = "ignored";
  addExpense(raw, "e1", 1, "ali", ["ali", "bilal", "hamza"]);
  raw.expenses[0].createdAt = "2026-12-05T15:00:00+05:00";
  const copy = Ledger.validateState(raw);
  assert.equal(copy.settings.hostelName, "Cedar Hostel");
  assert.equal(copy.members[0].name, "<script>alert('x')</script>");
  assert.equal(copy.members[0].unknown, undefined);
  assert.equal(copy.expenses[0].createdAt, "2026-12-05T10:00:00.000Z");
  copy.members[0].name = "Changed";
  copy.expenses[0].splits[0].amount = 0;
  assert.equal(raw.members[0].name, "  <script>alert('x')</script>  ");
  assert.equal(raw.expenses[0].splits[0].amount, 1);
});

test("import validation rejects broken references, duplicate IDs, invalid shares, and bad types", async t => {
  const changes = {
    "wrong schema": state => { state.schemaVersion = 2; },
    "wrong currency": state => { state.settings.currency = "USD"; },
    "empty hostel name": state => { state.settings.hostelName = " "; },
    "too long hostel name": state => { state.settings.hostelName = "a".repeat(61); },
    "duplicate roommate": state => { state.members[1].id = "ali"; },
    "active is not boolean": state => { state.members[0].active = "true"; },
    "long member name": state => { state.members[0].name = "a".repeat(61); },
    "invalid payer": state => { state.expenses[0].paidBy = "missing"; },
    "missing split member": state => { state.expenses[0].splits[0].memberId = "missing"; },
    "duplicate split member": state => { state.expenses[0].splits[1].memberId = "ali"; },
    "wrong split sum": state => { state.expenses[0].splits[0].amount += 1; },
    "empty splits": state => { state.expenses[0].splits = []; },
    "negative share": state => { state.expenses[0].splits[0].amount = -1; },
    "fractional share": state => { state.expenses[0].splits[0].amount = 1.5; },
    "zero expense": state => { state.expenses[0].amount = 0; },
    "numeric string expense": state => { state.expenses[0].amount = "30000"; },
    "oversized expense": state => { state.expenses[0].amount = Ledger.MAX_AMOUNT + 1; },
    "invalid category": state => { state.expenses[0].category = "unknown"; },
    "invalid expense date": state => { state.expenses[0].date = "2026-02-30"; },
    "duplicate expense": state => { state.expenses.push({ ...state.expenses[0] }); },
    "unknown payment sender": state => { state.payments[0].from = "missing"; },
    "unknown payment receiver": state => { state.payments[0].to = "missing"; },
    "self repayment": state => { state.payments[0].to = "bilal"; },
    "negative repayment": state => { state.payments[0].amount = -1; },
    "duplicate repayment": state => { state.payments.push({ ...state.payments[0] }); },
    "invalid creation timestamp": state => { state.payments[0].createdAt = "yesterday"; },
    "too many roommates": state => { state.members = Array.from({ length: 101 }, (_, i) => ({ id: String(i), name: "Member", room: "", active: true })); }
  };
  for (const [name, change] of Object.entries(changes)) {
    await t.test(name, () => {
      const state = household();
      addExpense(state, "e1", 30000, "ali", ["ali", "bilal", "hamza"]);
      addPayment(state, "p1", 1000, "bilal", "ali");
      change(state);
      assert.throws(() => Ledger.validateState(state), Error);
    });
  }
});

test("member IDs that resemble object property names remain safe and independent", () => {
  const state = household();
  state.members[0].id = "__proto__";
  state.members[1].id = "constructor";
  addExpense(state, "e1", 100, "__proto__", ["__proto__", "constructor"]);
  const validated = Ledger.validateState(state);
  assert.equal(Ledger.balances(validated)[0].balance, 50);
  assert.equal(Ledger.balances(validated)[1].balance, -50);
});

test("a deterministic variety of groups conserves all money and can be completely settled", () => {
  // A seeded generator makes a failed calculation reproducible.
  let seed = 92751;
  function random(max) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % max;
  }
  for (let scenario = 0; scenario < 100; scenario += 1) {
    const state = Ledger.emptyState();
    const count = 2 + random(8);
    state.members = Array.from({ length: count }, (_, i) => ({ id: "m" + i, name: "Member " + i, room: "", active: true }));
    const ids = state.members.map(member => member.id);
    for (let i = 0; i < 30; i += 1) {
      const participants = ids.filter(() => random(3) !== 0);
      if (!participants.length) participants.push(ids[0]);
      const amount = 1 + random(1000000);
      addExpense(state, "e" + i, amount, ids[random(count)], participants);
    }
    const before = JSON.stringify(state);
    const plan = Ledger.settlements(state);
    assert.equal(JSON.stringify(state), before, "Settlement calculations must not change saved records.");
    assert.equal(Ledger.balances(state).reduce((sum, row) => sum + row.balance, 0), 0);
    plan.forEach((payment, i) => {
      assert.ok(payment.amount > 0 && Number.isSafeInteger(payment.amount));
      addPayment(state, "p" + i, payment.amount, payment.from, payment.to);
    });
    Ledger.validateState(state);
    assert.ok(Ledger.balances(state).every(row => row.balance === 0), "Every proposed settlement must exactly clear the ledger.");
  }
});
