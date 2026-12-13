# Hostel Khata

A complete, responsive website for keeping shared hostel or flat expenses clear. Add roommates, record purchases, divide each expense among selected people, record repayments, and print a monthly statement.

Built with **HTML, CSS, and plain JavaScript**. The website has no framework, build step, package installation, API key, or backend dependency.

## Start the website

### Quickest way: open the standalone version

Open **Hostel-Khata.html** in a modern browser. This file contains the same HTML, CSS, accounting code, and application code in one document.

### Recommended for regular use: run the project folder locally

1. Extract the downloaded ZIP.
2. Open the `hostel-khata` folder in VS Code.
3. Open `index.html` using the Live Server extension.
4. Keep using the same browser and address to access the same records.

Alternatively, if Python is installed, open a terminal inside the project folder and run:

```bash
python -m http.server 8000
```

If your computer calls Python `python3`, use:

```bash
python3 -m http.server 8000
```

Open **http://localhost:8000** in your browser. Press **Ctrl+C** in the terminal when finished.

The local server only serves the project files. Your expense records still stay in your browser.

Browser storage for directly opened `file:` URLs can behave differently between browsers. A consistent local server address is the preferred option for regular use. Changing browser, hostname, protocol, or port creates a different storage location; use JSON backup and restore to move records.

## Project files

| File | Purpose |
|---|---|
| `index.html` | Page structure, navigation, forms, dialogs, and local SVG icons. |
| `styles.css` | Responsive layout, colours, components, focus states, and print styles. |
| `ledger.js` | Money parsing, equal splitting, validation, balances, settlement suggestions, and monthly reporting. |
| `app.js` | User interactions, rendering, browser storage, and import/export. |
| `Hostel-Khata.html` | Standalone version with all website code embedded. |
| `tests/ledger.test.js` | Optional automated tests for the accounting calculations. |
| `tests/source.test.js` | Optional checks for page wiring, local assets, and standalone packaging. |
| `README.md` | Setup instructions, usage, and an explanation for your project presentation. |

All interface assets are included locally. No external font, icon library, or chart library is required.

The standalone document is an alternative to the source files. If you edit the separate source files, open `index.html` to see those edits; an already-generated standalone document will keep its previous embedded copy.

## First use

The website starts with an empty khata.

- Choose **Add roommates** to start entering your own information.
- Choose **Try sample data** to explore an example with four roommates, expenses, and a repayment.
- Open **Data & backup** to change the hostel name, download a backup, restore data, load the example, or clear the records.

Loading sample data, restoring a backup, and clearing records ask for confirmation before replacing the current khata.

## Five main sections

### 1. Dashboard

See monthly spending, recent expenses, roommate balances, spending by category, and suggested settlements. The roommate balances and settlement suggestions are **all time**, even when the spending cards describe the current month.

A settlement suggestion is a possible transfer that would help clear balances. It is not a repayment until you record money that has actually changed hands.

### 2. Roommates

Add and edit a roommate's name and optional room or nickname. Archive a roommate who moves out, and restore them when needed.

Archiving keeps their past expenses, share allocations, repayments, and balance. Archived people can still take part in repayment records so you can settle outstanding amounts.

### 3. Expenses

Enter a description, total amount in PKR, date, category, and the person who paid. Choose only the roommates who shared that purchase.

The app splits the cost equally among the selected people. The payer does not have to be one of the selected participants: someone may pay for a purchase made for other roommates.

Use search and filters to find expenses. Edit an entry to correct it or delete an accidental entry. Balances are recalculated from the remaining records.

### 4. Repayments

Record the sender, recipient, amount, date, and optional note when one roommate repays another. Repayments affect balances but **do not count as new household spending**.

You can also edit or delete repayment records. The website keeps a record of transfers; it does not transfer money or connect to banking/payment accounts.

### 5. Monthly reports

Choose a month to see expenses, repayments, spending categories, and each roommate's opening and closing balances.

- **Opening:** all activity before the selected month.
- **Paid:** expenses the roommate paid for during the month.
- **Share:** their allocated share of expenses during the month.
- **Sent / received:** repayments dated in the month.
- **Closing:** the balance after all activity through the last day of that month.

Use **Print report** to print or choose your browser's **Save as PDF** destination. CSV export is also available.

## How the calculations work

### Money is stored in paise

All internal amounts are whole numbers of paise:

```text
Rs 12.50 = 1,250 paise
```

This avoids calculation errors caused by storing ordinary currency amounts as decimal fractions.

### Equal splits conserve the exact amount

For an expense of Rs 100 split among three people, the shares are:

```text
Rs 33.34 + Rs 33.33 + Rs 33.33 = Rs 100.00
```

Any remaining paise are distributed one at a time in the selected roommate order. The saved shares always add up to the exact expense total.

### Roommate balance

```text
Balance = expenses paid - allocated shares + repayments sent - repayments received
```

- A **positive** balance means the roommate should receive money.
- A **negative** balance means the roommate owes money.
- A **zero** balance means they are settled.

Every expense and repayment has equal and opposite effects across the group, so the sum of all roommate balances stays zero.

### Example for a class demonstration

1. Add **Ali**, **Bilal**, and **Hamza**.
2. Add an expense of **Rs 3,000** for groceries, paid by Ali and split among all three.
3. Each roommate's share is **Rs 1,000**.
4. Ali's balance is **+Rs 2,000**, Bilal's is **-Rs 1,000**, and Hamza's is **-Rs 1,000**.
5. Record a repayment of **Rs 1,000 from Bilal to Ali**.
6. Ali's balance becomes **+Rs 1,000**, Bilal's becomes **Rs 0**, and Hamza still owes **Rs 1,000**.
7. Open Monthly Reports and print the statement.

A partial repayment works the same way. The unpaid part remains in the balance.

## Saving, backups, and exports

### Browser storage

The app saves records using `localStorage`. Refreshing or closing the page does not normally remove them. Records belong to the current browser profile and exact website origin. Private browsing, clearing site data, or using a different device may remove or hide those records.

This is a single-browser tracker. It has no shared online database, user accounts, or synchronisation between roommates' devices.

### JSON backup

**Data & backup → Download backup** saves the complete khata: settings, roommates, expenses, and repayments.

Use **Choose backup** to restore a supported JSON backup. The app validates the file before replacing the existing data and asks for confirmation. Restore replaces the whole current khata; it does not merge two sets of records.

### CSV exports

- **Expenses:** exports the current filtered expense list with one row per participant's share. The expense total repeats on each split row; sum the **share** column for total spending across these rows, or deduplicate by expense ID before summing expense totals.
- **Repayments:** exports the repayment history.
- **Monthly report:** exports the selected month's roommate statement.

CSV files are useful for viewing in a spreadsheet. Use JSON for a complete restorable backup.

## Useful points for your presentation or viva

**Problem statement:** Roommates need a clear way to track who paid for shared purchases, how much each person should contribute, and which repayments have already happened. Hostel Khata keeps those records together and calculates balances automatically.

**HTML:** Defines the page sections, input forms, buttons, tables, and dialogs.

**CSS:** Handles the visual design, responsive layout for phones and desktops, and a clean printable report.

**JavaScript:** Responds to button clicks and form submissions, validates input, calculates splits and balances, updates the page, and saves data.

**Arrays and objects:** Store the lists of roommates, expenses, repayments, and the properties of each record.

**Functions:** Separate accounting logic from the interface. For example, the same balance function supports the dashboard, settlement suggestions, and reports.

**DOM manipulation:** Displays the saved data and calculated totals without reloading the whole page.

**Events:** Connect interactions such as form submission, changing filters, clicking navigation, and importing a backup to the correct functions.

**Validation:** Checks amounts, dates, references to roommates, and whether the allocated shares add up correctly before accepting records.

**Main limitation:** Each browser has its own records. A future shared version could add a backend with authentication and a database; those are outside this project's current scope.

## Optional developer tests

Node.js is needed only if you want to run the automated accounting tests. It is **not** needed to use the website.

From the project folder, run:

```bash
node --test tests/ledger.test.js
```

The tests cover currency parsing, remainder handling, repayments, balance conservation, monthly carryover, archive history, and invalid backup data.

To run the accounting tests and source-package checks together:

```bash
node --test tests/ledger.test.js tests/source.test.js
```

### Verification performed

All **50 automated checks passed**: 44 accounting checks and six source-package checks. The source checks cover labels and IDs, JavaScript targets, navigation and button handlers, local assets, JavaScript syntax, and the self-contained standalone document.

Interactive browser and visual-layout testing was not completed in the build environment. These automated results verify the accounting logic and source wiring; they are not a claim of end-to-end browser testing.

## Customisation ideas

Start by changing colours in `styles.css`, the page wording in `index.html`, or the hostel name in Data & backup. Read the comments in `ledger.js` to understand the calculations before changing them.

Possible later additions include an Urdu/English language switch, custom percentage splits, a recurring-expense helper, or a backend for shared access. The current project keeps the basic workflow complete and understandable.
