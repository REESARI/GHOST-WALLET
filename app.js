/* =============================================================
   app.js — GhostWallet Application Logic
   This file does all the thinking. It:
   - Loads and saves data using localStorage (browser storage)
   - Calculates budget, reserved money, and available spending
   - Handles form submissions for goals and purchases
   - Checks whether a purchase exceeds available funds
   - Shows a warning popup before allowing an overspend
   - Updates the screen whenever data changes

   HOW THE MONEY MATH WORKS:
   ─────────────────────────
   Total Budget          = amount you set (e.g. ₹10,000)
   Reserved for Goals    = sum of all your goal target amounts
   Available to Spend    = Total Budget - Reserved - Money Already Spent
   
   This means goal money is NEVER counted as available spending money.
   Purchases always reduce Available to Spend, not goal funds.
   ============================================================= */

// ─── 1. STATE ────────────────────────────────────────────────────────────────
// "state" is one object that holds all the app's data.
// Every time the page loads, we read this from localStorage.
// Every time data changes, we save it back.

let state = {
  totalBudget: 0,          // The total simulated money the user starts with
  goals: [],               // Array of goal objects { id, name, target }
  purchases: [],           // Array of purchase objects { id, desc, amount, overBudget, date }
};

// Invoice state must exist before the startup render() calls renderInvoices().
let invoices = [];
let pollerId = null;
let invoiceSubmitting = false;

// ─── 2. PERSISTENCE (Save & Load) ────────────────────────────────────────────

function saveState() {
  // JSON.stringify converts the object to a text string so it can be stored
  localStorage.setItem('ghostwallet_state', JSON.stringify(state));
}

function loadState() {
  const saved = localStorage.getItem('ghostwallet_state');
  if (saved) {
    // JSON.parse converts the text string back into an object
    state = JSON.parse(saved);
  }
}

// ─── 3. CALCULATIONS ─────────────────────────────────────────────────────────
// These functions compute derived numbers from the raw state.
// They are pure: they only read, never write.

function getTotalReserved() {
  // Add up all goal target amounts
  return state.goals.reduce((sum, goal) => sum + goal.target, 0);
}

function getTotalSpent() {
  // Add up all purchase amounts
  return state.purchases.reduce((sum, p) => sum + p.amount, 0);
}

function getAvailable() {
  // Available = Total Budget - Reserved for Goals - Already Spent
  // This ensures goal money is completely protected from spending
  const available = state.totalBudget - getTotalReserved() - getTotalSpent();
  return Math.max(available, 0); // Never show a negative available (floor at 0)
}

function getRealAvailable() {
  // Same as getAvailable but CAN be negative (used for overspend checks)
  return state.totalBudget - getTotalReserved() - getTotalSpent();
}

// ─── 4. FORMATTING ───────────────────────────────────────────────────────────

function formatRupees(amount) {
  // Formats a number as Indian Rupees with commas: 10000 → ₹10,000
  return '₹' + Number(amount).toLocaleString('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function formatDate(isoString) {
  const d = new Date(isoString);
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function makeId() {
  // Creates a simple unique ID using the current timestamp
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

// ─── 5. RENDER (Draw the screen) ─────────────────────────────────────────────
// This one big function redraws every part of the page using current state.
// We call it after every change so the screen is always in sync with the data.

function render() {
  const reserved  = getTotalReserved();
  const spent     = getTotalSpent();
  const available = getAvailable();

  // --- 5a. Dashboard cards ---
  document.getElementById('stat-total').textContent     = formatRupees(state.totalBudget);
  document.getElementById('stat-reserved').textContent  = formatRupees(reserved);
  document.getElementById('stat-available').textContent = formatRupees(available);
  document.getElementById('stat-spent').textContent     = formatRupees(spent);

  // Show/hide setup banner vs main content
  const hasBudget = state.totalBudget > 0;
  document.getElementById('setup-section').style.display    = hasBudget ? 'none'  : 'block';
  document.getElementById('main-content').style.display     = hasBudget ? 'block' : 'none';

  // --- 5b. Goals list ---
  const goalsContainer = document.getElementById('goals-list');
  if (state.goals.length === 0) {
    goalsContainer.innerHTML = `
      <div class="empty-state">No savings goals yet. Create one below.</div>`;
  } else {
    goalsContainer.innerHTML = state.goals.map(goal => {
      // Each goal shows a progress bar of reserved ÷ target
      // Since we reserve the full target amount, it's always "fully reserved"
      // unless the total budget is less than the target
      const fundedPercent = Math.min(100, (state.totalBudget >= reserved ? 100 : (state.totalBudget / reserved) * 100));
      
      // More meaningful: show what % of this goal's target is "safe" given remaining budget
      const safeAmount    = Math.min(goal.target, Math.max(0, state.totalBudget - spent - (reserved - goal.target)));
      const safePercent   = goal.target > 0 ? Math.min(100, (safeAmount / goal.target) * 100) : 0;
      const isDanger      = safePercent < 100;

      return `
        <div class="goal-card">
          <div class="goal-header">
            <div class="goal-name">🎯 ${escapeHtml(goal.name)}</div>
            <div class="goal-amounts">
              Goal: <span>${formatRupees(goal.target)}</span>
              <br>Safe: ${formatRupees(safeAmount)}
            </div>
          </div>
          <div class="progress-track">
            <div class="progress-fill ${isDanger ? 'danger' : ''}"
                 style="width: ${safePercent}%"></div>
          </div>
          <div class="progress-label">
            <span>${isDanger ? '⚠️ Budget under pressure' : '✅ Fully protected'}</span>
            <span>${Math.round(safePercent)}% safe</span>
          </div>
          <div style="margin-top:0.6rem">
            <button class="btn-delete-goal" onclick="deleteGoal('${goal.id}')">✕ Remove</button>
          </div>
        </div>`;
    }).join('');
  }

  // --- 5c. Purchase history ---
  const purchaseContainer = document.getElementById('purchase-list');
  if (state.purchases.length === 0) {
    purchaseContainer.innerHTML = `
      <div class="empty-state">No purchases recorded yet.</div>`;
  } else {
    // Show newest purchases first
    const sorted = [...state.purchases].reverse();
    purchaseContainer.innerHTML = `<div class="purchase-list">` +
      sorted.map(p => `
        <div class="purchase-item">
          <span class="purchase-desc">${escapeHtml(p.desc)}</span>
          ${p.overBudget ? `<span class="purchase-flag">⚠ Over budget</span>` : ''}
          <span class="purchase-amount">${formatRupees(p.amount)}</span>
          <span class="purchase-date">${formatDate(p.date)}</span>
        </div>`).join('') +
      `</div>`;
  }

  // --- 5d. Available budget note under purchase form ---
  const noteEl = document.getElementById('available-note');
  if (noteEl) {
    const color = available === 0 ? 'var(--accent-red)' : 'var(--accent-green)';
    noteEl.innerHTML = `Available to spend: <strong style="color:${color}">${formatRupees(available)}</strong>`;
  }

  // --- 5e. Invoices section ---
  renderInvoices();
}

// ─── 6. SETUP BUDGET ─────────────────────────────────────────────────────────

function setupBudget() {
  const input = document.getElementById('budget-input');
  const value = parseFloat(input.value);

  if (!value || value <= 0) {
    showToast('Please enter a valid budget amount.', 'error');
    return;
  }

  state.totalBudget = value;
  saveState();
  render();
  showToast('Budget set successfully! 🎉', 'success');
  input.value = '';
}

// ─── 7. GOALS ────────────────────────────────────────────────────────────────

function addGoal() {
  const nameInput   = document.getElementById('goal-name');
  const targetInput = document.getElementById('goal-target');
  const name        = nameInput.value.trim();
  const target      = parseFloat(targetInput.value);

  if (!name) {
    showToast('Please enter a goal name.', 'error');
    return;
  }
  if (!target || target <= 0) {
    showToast('Please enter a valid target amount.', 'error');
    return;
  }

  // Check if the new goal would exceed the total budget
  const newReserved = getTotalReserved() + target;
  if (newReserved > state.totalBudget) {
    showToast(
      `Goal needs ${formatRupees(target)} but only ${formatRupees(state.totalBudget - getTotalReserved())} is unreserved.`,
      'warning'
    );
    return;
  }

  const newGoal = { id: makeId(), name, target };
  state.goals.push(newGoal);
  saveState();
  render();

  nameInput.value   = '';
  targetInput.value = '';
  showToast(`Goal "${name}" created and ${formatRupees(target)} reserved. ✅`, 'success');
}

function deleteGoal(id) {
  state.goals = state.goals.filter(g => g.id !== id);
  saveState();
  render();
  showToast('Goal removed.', 'success');
}

// ─── 8. PURCHASES ────────────────────────────────────────────────────────────
// This section has two parts:
// (A) attemptPurchase: checks if over budget, and either records or warns
// (B) recordPurchase: actually saves the purchase to state

// The purchase that is currently being reviewed (if over budget)
let pendingPurchase = null;

function attemptPurchase() {
  const descInput   = document.getElementById('purchase-desc');
  const amountInput = document.getElementById('purchase-amount');
  const desc        = descInput.value.trim();
  const amount      = parseFloat(amountInput.value);

  if (!desc) {
    showToast('Please describe the purchase.', 'error');
    return;
  }
  if (!amount || amount <= 0) {
    showToast('Please enter a valid amount.', 'error');
    return;
  }

  const currentAvailable = getRealAvailable(); // can be negative

  if (amount > currentAvailable) {
    // ── OVER BUDGET: store as pending and show warning ──
    pendingPurchase = { desc, amount };
    showOverspendWarning(desc, amount, currentAvailable);
  } else {
    // ── WITHIN BUDGET: record immediately ──
    recordPurchase(desc, amount, false);
    descInput.value   = '';
    amountInput.value = '';
  }
}

function recordPurchase(desc, amount, overBudget) {
  const purchase = {
    id: makeId(),
    desc,
    amount,
    overBudget,
    date: new Date().toISOString(),
  };
  state.purchases.push(purchase);
  saveState();
  render();
  showToast(`Purchase of ${formatRupees(amount)} recorded.`, overBudget ? 'warning' : 'success');
}

// ─── 9. OVERSPEND WARNING MODAL ───────────────────────────────────────────────

function showOverspendWarning(desc, amount, currentAvailable) {
  const shortfall = amount - Math.max(currentAvailable, 0);
  // How much available is left after this purchase (may be negative)
  const afterPurchase = currentAvailable - amount;

  // Build the impact breakdown text
  const impactHTML = `
    <div class="impact-box">
      <div class="impact-row neutral">
        <span>Available before purchase</span>
        <span>${formatRupees(Math.max(currentAvailable, 0))}</span>
      </div>
      <div class="impact-row negative">
        <span>This purchase</span>
        <span>− ${formatRupees(amount)}</span>
      </div>
      <div class="impact-row result">
        <span>Available after</span>
        <span>${formatRupees(afterPurchase)} ${afterPurchase < 0 ? '(deficit)' : ''}</span>
      </div>
    </div>`;

  const goalNames = state.goals.map(g => g.name).join(', ') || 'your savings goals';

  document.getElementById('modal-impact').innerHTML = `
    <p>You want to spend <strong>${formatRupees(amount)}</strong> on "<strong>${escapeHtml(desc)}</strong>".</p>
    <p>You only have <strong>${formatRupees(Math.max(currentAvailable, 0))}</strong> available 
    (after reserving <strong>${formatRupees(getTotalReserved())}</strong> for: ${escapeHtml(goalNames)}).</p>
    ${impactHTML}
    <p>Continuing would create a shortfall of <strong style="color:var(--accent-red)">${formatRupees(shortfall)}</strong>, 
    which could put <strong>${escapeHtml(goalNames)}</strong> at risk.</p>`;

  document.getElementById('overspend-modal').classList.add('active');
}

function closeModal() {
  document.getElementById('overspend-modal').classList.remove('active');
  pendingPurchase = null;
}

function confirmOverspend() {
  // User chose to proceed despite the warning
  if (!pendingPurchase) return;
  const { desc, amount } = pendingPurchase;

  // Clear form inputs
  document.getElementById('purchase-desc').value   = '';
  document.getElementById('purchase-amount').value = '';

  closeModal();
  recordPurchase(desc, amount, true); // true = flagged as over budget
}

// ─── 10. TOAST NOTIFICATIONS ─────────────────────────────────────────────────

let toastTimer = null;

function showToast(message, type = 'success') {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.className   = `toast ${type} show`;

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove('show');
  }, 3500);
}

// ─── 11. SECURITY HELPER ─────────────────────────────────────────────────────
// Always escape user text before inserting into HTML.
// This prevents a basic security issue called XSS (cross-site scripting).

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ─── 12. KEYBOARD SHORTCUTS ──────────────────────────────────────────────────

document.addEventListener('keydown', (e) => {
  // Press Escape to close the warning modal
  if (e.key === 'Escape') closeModal();
});

// ─── 13. BOOT ────────────────────────────────────────────────────────────────
// This runs once when the page first loads.

loadState();
render();
// Check whether we are returning from a successful PayPal Sandbox payment.
// The /paypal-return page stores the server-verified purchase data in
// sessionStorage before navigating back here. We pick it up once and clear it
// so it is never processed a second time.
(function checkPayPalReturn() {
  const raw = sessionStorage.getItem('paypal_confirmed');
  if (!raw) return;                   // normal page load - nothing to do
  sessionStorage.removeItem('paypal_confirmed');  // consume immediately

  let confirmed;
  try { confirmed = JSON.parse(raw); } catch (_) { return; }

  if (!confirmed || !confirmed.desc || !confirmed.amount) return;

  // Record the purchase using server-verified data.
  // recordPurchase() follows all existing budgeting rules (overBudget flag etc.)
  const amount    = parseFloat(confirmed.amount);
  const available = getRealAvailable();
  const overBudget = amount > available;
  recordPurchase(confirmed.desc, amount, overBudget);
  showToast('PayPal payment confirmed! Purchase added to history. ✅', 'success');
})();


// ─── 14. PAYPAL SANDBOX CHECKOUT ─────────────────────────────────────────────
// This function is called when the user clicks "Pay with PayPal (Sandbox)".
//
// What it does:
//   1. Reads the description and amount from the existing purchase form fields
//   2. Validates them using the same rules as the existing Record Purchase flow
//   3. Sends a POST request to /api/create-order on the local server
//   4. If the server returns an approvalUrl, redirects the browser to PayPal
//
// What it does NOT do:
//   - It does not record a purchase or change any wallet balance
//   - It does not contain PayPal credentials (those live in .env on the server)
//   - It does not capture or confirm the payment (that is a future step)
//
// Currency note: PayPal Sandbox requires USD. The wallet uses  internally.
// For this Sandbox demo we send the numeric amount as USD so the PayPal
// test flow works. Real currency conversion would be added in a future step.

async function initiatePayPalCheckout() {
  // --- 14a. Read values from the existing form fields ---
  const desc   = document.getElementById('purchase-desc').value.trim();
  const amount = parseFloat(document.getElementById('purchase-amount').value);

  // --- 14b. Validate — same rules as attemptPurchase() ---
  if (!desc) {
    showToast('Please describe the purchase before paying with PayPal.', 'error');
    return;
  }
  if (!amount || amount <= 0) {
    showToast('Please enter a valid amount before paying with PayPal.', 'error');
    return;
  }
  // The server enforces a $100 USD limit on this test endpoint
  if (amount > 100) {
    showToast('PayPal Sandbox test is limited to amounts up to 100 USD.', 'warning');
    return;
  }

  // --- 14c. Grab UI elements for feedback ---
  const btn    = document.getElementById('btn-paypal');
  const status = document.getElementById('paypal-status');

  // --- 14d. Show loading state so the user knows something is happening ---
  // Disabling the button prevents double-clicks while the request is in flight.
  btn.disabled       = true;
  status.textContent = '⏳ Connecting to PayPal Sandbox…';
  status.className   = 'paypal-status loading';

  // --- 14e. Call the backend to create a PayPal order ---
  // fetch() sends an HTTP request from the browser to our local server.
  // 'await' pauses here until the server responds (but doesn't freeze the page).
  let data;
  try {
    const response = await fetch('/api/create-order', {
      method: 'POST',
      // Tell the server we're sending JSON
      headers: { 'Content-Type': 'application/json' },
      // JSON.stringify turns the object into a text string the server can read
      body: JSON.stringify({
        itemName:    desc,
        amount:      amount,
        currency:    'USD',      // PayPal Sandbox requires USD
        paymentType: 'purchase', // tells the server this is a purchase, not a goal
      }),
    });

    // Parse the JSON the server sent back
    data = await response.json();

    // If the server returned an error status code, treat it as a failure
    if (!response.ok) {
      throw new Error(data.message || 'Server returned an error.');
    }
  } catch (err) {
    // Network failure or server error — show the message and re-enable the button
    btn.disabled       = false;
    status.textContent = '❌ ' + (err.message || 'Could not reach the server. Is it running?');
    status.className   = 'paypal-status error';
    return;
  }

  // --- 14f. Verify the response contains what we need ---
  if (!data.approvalUrl) {
    btn.disabled       = false;
    status.textContent = '❌ PayPal did not return an approval link. Check server logs.';
    status.className   = 'paypal-status error';
    return;
  }

  // --- 14g. Success — redirect to PayPal Sandbox ---
  // Update the status line so the user sees a transition message before leaving.
  status.textContent = '✅ Order created! Redirecting to PayPal…';
  status.className   = 'paypal-status info';

  // window.location.href redirects the whole browser tab to the PayPal page.
  // The user logs in with their Sandbox buyer account and approves the payment.
  // After approval, PayPal will redirect back to the return_url set in server.js.
  // NOTE: wallet balances and purchase history are NOT updated here.
  //       That happens only after a future /api/capture-order step confirms payment.
  window.location.href = data.approvalUrl;
}

// =============================================================================
// INVOICE MANAGEMENT (paypal-invoicing feature)
// All functions in this section are new additions — no existing code is modified.
// localStorage key: 'ghostwallet_invoices'  (isolated from 'ghostwallet_state')
// =============================================================================

// --- loadInvoices() ----------------------------------------------------------
// Reads the ghostwallet_invoices array from localStorage into the `invoices` var.
// Called at boot and before any operation that reads invoice data.
// Never touches ghostwallet_state.
function loadInvoices() {
  try {
    const raw = localStorage.getItem('ghostwallet_invoices');
    invoices = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(invoices)) invoices = [];
  } catch (_) {
    invoices = [];
  }
}

// --- saveInvoices() ----------------------------------------------------------
// Writes the `invoices` array back to localStorage.
// Called after any mutation (add, update, delete).
function saveInvoices() {
  localStorage.setItem('ghostwallet_invoices', JSON.stringify(invoices));
}

// --- getInvoiceStatusLabel() ------------------------------------------------
// Maps the raw PayPal status to the label shown in the dashboard.

function getInvoiceStatusLabel(paypalStatus, dueDate) {
  const status = String(paypalStatus || 'UNKNOWN').toUpperCase();

  if (status === 'PAID' || status === 'MARKED_AS_PAID') {
    return 'Paid';
  }

  if (status === 'DRAFT') {
    return 'Draft';
  }

  const today = new Date();
  const localToday = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0')
  ].join('-');

  if (
    dueDate &&
    String(dueDate).slice(0, 10) < localToday &&
    (status === 'SENT' || status === 'UNPAID')
  ) {
    return 'Overdue';
  }

  if (status === 'SENT' || status === 'UNPAID') {
    return 'Sent';
  }

  return status;
}

// --- renderInvoices() --------------------------------------------------------
// Renders the invoice dashboard entirely from the localStorage-backed array.
function renderInvoices() {
  if (pollerId) {
    clearInterval(pollerId);
    pollerId = null;
  }

  const list = document.getElementById('invoice-list');
  if (!list) return;
  renderInvoiceStats();
  renderFinancialSummary();
  renderCashFlowChart();
  renderAiMoneyChart();

  if (!Array.isArray(invoices) || invoices.length === 0) {
    list.innerHTML = '<div class="empty-state">No invoices yet. Create one above to get started.</div>';
    return;
  }

  list.innerHTML = invoices.map((inv) => {
    const status = getInvoiceStatusLabel(inv.paypalStatus, inv.dueDate);
    const statusKey = status.toLowerCase();
    const amount = Number(inv.amount);
    const formattedAmount = Number.isFinite(amount)
      ? amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : String(inv.amount);

    let formattedDueDate = String(inv.dueDate || 'Unknown');
    if (inv.dueDate) {
      const dueDateObject = new Date(String(inv.dueDate) + 'T00:00:00');
      if (!Number.isNaN(dueDateObject.getTime())) {
        formattedDueDate = dueDateObject.toLocaleDateString(undefined, {
          day: 'numeric', month: 'short', year: 'numeric'
        });
      }
    }

// --- Render Invoice Statistics ----------------------------------------------


    return `
      <article class="invoice-card">
        <div class="invoice-header">
          <div>
            <h3 class="invoice-client">${escapeHtml(inv.clientName)}</h3>
            <p class="invoice-meta">${escapeHtml(inv.clientEmail)}</p>
          </div>
          <span class="invoice-status-badge status-${statusKey}">${escapeHtml(status)}</span>
        </div>
        <p class="invoice-description">${escapeHtml(inv.description)}</p>
        <div class="invoice-details">
          <span><strong>${escapeHtml(inv.currency)}</strong> ${escapeHtml(formattedAmount)}</span>
          <span>Due ${escapeHtml(formattedDueDate)}</span>
        </div>
        
        
        <button
          type="button"
          class="btn-delete-invoice"
          data-invoice-id="${escapeHtml(String(inv.id))}"
          onclick="deleteInvoice(this.dataset.invoiceId)"
        >Remove</button>

      </article>`;
  }).join('');

  startInvoicePoller();
}
function renderInvoiceStats() {
  const statsBox = document.getElementById('invoice-stats');

  if (!statsBox) return;

  const stats = {
    total: invoices.length,
    paid: 0,
    pending: 0,
    overdue: 0
  };

  invoices.forEach(inv => {
    const status = getInvoiceStatusLabel(
      inv.paypalStatus,
      inv.dueDate
    );

    if (status === 'Paid') {
      stats.paid++;
    } else if (status === 'Overdue') {
      stats.overdue++;
    } else if (status === 'Sent') {
      stats.pending++;
    }
  });

  statsBox.innerHTML = `
    <div class="invoice-stat-card">
      <h3>Total Invoices</h3>
      <p>${stats.total}</p>
    </div>

    <div class="invoice-stat-card">
      <h3>Paid</h3>
      <p>${stats.paid}</p>
    </div>

    <div class="invoice-stat-card">
      <h3>Pending</h3>
      <p>${stats.pending}</p>
    </div>

    <div class="invoice-stat-card">
      <h3>Overdue</h3>
      <p>${stats.overdue}</p>
    </div>
  `;
}

// --- Calculate AI Financial Dashboard Data -------------------------------
function calculateFinancialSummary() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const monthEnd = new Date(
    today.getFullYear(),
    today.getMonth() + 1,
    0
  );

  const summary = {
    received: 0,
    outstanding: 0,
    overdue: 0,
    expectedByMonthEnd: 0
  };

  invoices.forEach(inv => {
    // This dashboard currently analyses USD invoices only.
    if (String(inv.currency).toUpperCase() !== 'USD') {
      return;
    }

    const amount = Number(inv.amount);

    if (!Number.isFinite(amount) || amount <= 0) {
      return;
    }

    const status = getInvoiceStatusLabel(
      inv.paypalStatus,
      inv.dueDate
    );

    if (status === 'Paid') {
      summary.received += amount;
    } else if (status === 'Sent' || status === 'Overdue') {
      summary.outstanding += amount;

      if (status === 'Overdue') {
        summary.overdue += amount;
      } else if (inv.dueDate) {
        const dueDate = new Date(
          String(inv.dueDate).slice(0, 10) + 'T00:00:00'
        );

        if (
          !Number.isNaN(dueDate.getTime()) &&
          dueDate >= today &&
          dueDate <= monthEnd
        ) {
          summary.expectedByMonthEnd += amount;
        }
      }
    }
  });

  return summary;
}

function renderFinancialSummary() {
  const summaryBox = document.getElementById('financial-summary');

  if (!summaryBox) return;

  const summary = calculateFinancialSummary();

  const formatUSD = amount =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD'
    }).format(amount);

  summaryBox.innerHTML = `
    <div class="invoice-stat-card">
      <h3>Total Received</h3>
      <p>${formatUSD(summary.received)}</p>
    </div>

    <div class="invoice-stat-card">
      <h3>Outstanding</h3>
      <p>${formatUSD(summary.outstanding)}</p>
    </div>

    <div class="invoice-stat-card">
      <h3>Overdue Amount</h3>
      <p>${formatUSD(summary.overdue)}</p>
    </div>

    <div class="invoice-stat-card">
      <h3>Expected by Month-End</h3>
      <p>${formatUSD(summary.expectedByMonthEnd)}</p>
    </div>
  `;
}


function renderCashFlowChart() {
  const canvas = document.getElementById('cashflow-chart');

  if (!canvas || typeof Chart === 'undefined') return;

  // Remove the previous chart before creating a new one.
  const existingChart = Chart.getChart(canvas);

  if (existingChart) {
    existingChart.destroy();
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const projections = {};

  invoices.forEach(inv => {
    if (String(inv.currency).toUpperCase() !== 'USD') return;

    const status = getInvoiceStatusLabel(
      inv.paypalStatus,
      inv.dueDate
    );

    // Include only sent, unpaid invoices with future due dates.
    if (status !== 'Sent' || !inv.dueDate) return;

    const date = String(inv.dueDate).slice(0, 10);
    const dueDate = new Date(date + 'T00:00:00');

    if (
      Number.isNaN(dueDate.getTime()) ||
      dueDate < today
    ) return;

    const amount = Number(inv.amount);

    if (!Number.isFinite(amount) || amount <= 0) return;

    projections[date] = (projections[date] || 0) + amount;
  });

  const entries = Object.entries(projections)
    .sort(([a], [b]) => a.localeCompare(b));

  const labels = entries.map(([date]) =>
    new Date(date + 'T00:00:00').toLocaleDateString('en-US', {
      day: 'numeric',
      month: 'short'
    })
  );

  const amounts = entries.map(([, amount]) => amount);

  const ctx = canvas.getContext('2d');

  new Chart(ctx, {
    type: 'bar',

    data: {
      labels: labels,
      datasets: [{
        label: 'Expected Incoming Payments',
        data: amounts,
        backgroundColor: '#8b5cf6',
        borderColor: '#a78bfa',
        borderWidth: 1,
        borderRadius: 8,
        maxBarThickness: 65
      }]
    },

    options: {
      responsive: true,
      maintainAspectRatio: false,

      plugins: {
        legend: {
          labels: {
            color: '#e2e8f0'
          }
        },
        tooltip: {
          callbacks: {
            label: context =>
              'Expected: ' +
              new Intl.NumberFormat('en-US', {
                style: 'currency',
                currency: 'USD'
              }).format(context.parsed.y)
          }
        }
      },

      scales: {
        x: {
          ticks: {
            color: '#cbd5e1'
          },
          grid: {
            display: false
          }
        },

        y: {
          beginAtZero: true,
          ticks: {
            color: '#cbd5e1',
            callback: value => '$' + value
          },
          grid: {
            color: 'rgba(255,255,255,0.08)'
          }
        }
      }
    }
  });
}

function renderAiMoneyChart() {
  const canvas = document.getElementById('ai-money-chart');

  if (!canvas || typeof Chart === 'undefined') return;

  // Get the latest financial figures
  const summary = calculateFinancialSummary();

  // Remove the previous chart before updating
  const existingChart = Chart.getChart(canvas);

  if (existingChart) {
    existingChart.destroy();
  }

  new Chart(canvas, {
    type: 'doughnut',

    data: {
      labels: ['Received', 'Outstanding'],

      datasets: [{
        data: [
          summary.received,
          summary.outstanding
        ],

        backgroundColor: [
          '#10b981',
          '#8b5cf6'
        ],

        borderColor: '#211b38',
        borderWidth: 4,
        hoverOffset: 10
      }]
    },

    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '72%',

      plugins: {
        legend: {
          position: 'bottom',
          labels: {
            color: '#e2e8f0',
            padding: 18,
            usePointStyle: true
          }
        },

        tooltip: {
          callbacks: {
            label: context => {
              return context.label + ': ' +
                new Intl.NumberFormat('en-US', {
                  style: 'currency',
                  currency: 'USD'
                }).format(context.parsed);
            }
          }
        }
      }
    }
  });
}



// --- Generate AI Payment Reminder -------------------------------------------



// --- Generate AI Invoice Insights -------------------------------------------
async function generateInvoiceInsights() {
  const resultBox = document.getElementById('ai-invoice-insights');

  if (!resultBox) return;

  if (!Array.isArray(invoices) || invoices.length === 0) {
    resultBox.textContent = 'No invoices available for analysis. Create an invoice first.';
    return;
  }

  resultBox.textContent = '✨ Gemini is analysing your invoices...';

  try {
    const invoiceData = invoices.map(inv => ({
      clientName: inv.clientName,
      description: inv.description,
      amount: inv.amount,
      currency: inv.currency,
      dueDate: inv.dueDate,
      paypalStatus: getInvoiceStatusLabel(
        inv.paypalStatus,
        inv.dueDate
      )
    }));

    const response = await fetch('/api/ai/invoice-insights', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
  invoices: invoiceData,
  financialSummary: calculateFinancialSummary()

      })
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || 'Could not generate invoice insights.');
    }

    renderAiInsightCards(data.insights);
resultBox.style.whiteSpace = 'pre-line';

  } catch (error) {
    console.error('[AI Invoice Insights]', error);
    resultBox.textContent = 'Unable to generate insights: ' + error.message;
  }
}


// --- deleteInvoice() ---------------------------------------------------------
// Deletes only the local invoice record; it makes no PayPal API request.
function deleteInvoice(id) {
  const beforeCount = invoices.length;
  invoices = invoices.filter((inv) => String(inv.id) !== String(id));

  if (invoices.length === beforeCount) {
    showToast('Invoice could not be found.', 'error');
    return;
  }

  saveInvoices();
  renderInvoices();
  showToast('Invoice removed.', 'success');
}

// --- submitInvoice() ---------------------------------------------------------
// Validates the form, submits it to the existing backend, and persists the result.

async function submitInvoice() {
  if (invoiceSubmitting) return;

  const clientName = document.getElementById('inv-client-name').value.trim();
  const clientEmail = document.getElementById('inv-client-email').value.trim();
  const description = document.getElementById('inv-description').value.trim();
  const amountText = document.getElementById('inv-amount').value.trim();
  const amount = Number(amountText);
  const currency = document.getElementById('inv-currency').value;
  const dueDate = document.getElementById('inv-due-date').value;
  const submitButton = document.getElementById('btn-invoice-submit');
  const statusLine = document.getElementById('invoice-submit-status');

  const errors = [];
  if (!clientName) errors.push('Client name is required.');
  if (!clientEmail) {
    errors.push('Client email is required.');
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail)) {
    errors.push('Enter a valid client email address.');
  }
  if (!description) errors.push('Invoice description is required.');
  if (!amountText || !Number.isFinite(amount) || amount <= 0) {
    errors.push('Amount must be a positive number.');
  }
  if (!['USD', 'EUR', 'GBP'].includes(currency)) {
    errors.push('Choose a supported currency.');
  }
  if (!dueDate) {
    errors.push('Due date is required.');
  } else {
    const today = new Date().toISOString().slice(0, 10);
    if (dueDate < today) errors.push('Due date must be today or a future date.');
  }

  if (errors.length > 0) {
    statusLine.textContent = '❌ ' + errors.join(' ');
    statusLine.className = 'paypal-status error';
    showToast(errors[0], 'error');
    return;
  }

  invoiceSubmitting = true;
  submitButton.disabled = true;
  statusLine.textContent = '⏳ Creating and sending the PayPal invoice…';
  statusLine.className = 'paypal-status loading';

  try {
    const response = await fetch('/api/invoices/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientName,
        clientEmail,
        description,
        amount,
        currency,
        dueDate,
      }),
    });

    let data;
    try {
      data = await response.json();
    } catch (_) {
      data = {};
    }

    if (data.status === 'ok' && data.invoiceId) {
      const record = {
        id: makeId(),
        paypalInvoiceId: data.invoiceId,
        clientName,
        clientEmail,
        description,
        amount,
        currency,
        dueDate,
        paypalStatus: data.paypalStatus || 'SENT',
        createdAt: new Date().toISOString(),
      };

      invoices.push(record);
      saveInvoices();
      renderInvoices();

      document.getElementById('inv-client-name').value = '';
      document.getElementById('inv-client-email').value = '';
      document.getElementById('inv-description').value = '';
      document.getElementById('inv-amount').value = '';
      document.getElementById('inv-due-date').value = '';

      statusLine.textContent = '✅ Invoice created and sent.';
      statusLine.className = 'paypal-status info';
      showToast('Invoice created and sent.', 'success');
    } else if (data.status === 'draft' && data.invoiceId) {
      invoices.push({
        id: makeId(),
        paypalInvoiceId: data.invoiceId,
        clientName,
        clientEmail,
        description,
        amount,
        currency,
        dueDate,
        paypalStatus: 'DRAFT',
        createdAt: new Date().toISOString(),
      });
      saveInvoices();
      renderInvoices();

      statusLine.textContent = '⚠️ ' + (data.message || 'Invoice was saved as a draft.');
      statusLine.className = 'paypal-status loading';
      showToast(data.message || 'Invoice saved as a draft.', 'warning');
    } else {
      throw new Error(data.message || 'The server could not create the invoice.');
    }
  } catch (error) {
    statusLine.textContent = '❌ ' + (error.message || 'Could not reach the server.');
    statusLine.className = 'paypal-status error';
    showToast(error.message || 'Could not reach the server.', 'error');
  } finally {
    invoiceSubmitting = false;
    submitButton.disabled = false;
  }
}

// --- startInvoicePoller() ----------------------------------------------------
// Refreshes every non-terminal invoice once per minute.
function startInvoicePoller() {
  if (pollerId) {
    clearInterval(pollerId);
    pollerId = null;
  }

  const hasActiveInvoice = invoices.some((inv) => {
    const status = String(inv.paypalStatus || '').toUpperCase();
    return status !== 'PAID' && status !== 'MARKED_AS_PAID';
  });

  if (!hasActiveInvoice) return;

  pollerId = setInterval(async () => {
    const activeInvoices = invoices.filter((inv) => {
      const status = String(inv.paypalStatus || '').toUpperCase();
      return status !== 'PAID' && status !== 'MARKED_AS_PAID';
    });

    let changed = false;

    await Promise.all(activeInvoices.map(async (inv) => {
      try {
        const response = await fetch(`/api/invoices/${encodeURIComponent(inv.paypalInvoiceId)}/status`);
        let data;
        try {
          data = await response.json();
        } catch (_) {
          data = {};
        }

        if (!response.ok) {
          throw new Error(data.message || `Invoice status check failed (HTTP ${response.status}).`);
        }

        if (data.paypalStatus) {
          inv.paypalStatus = data.paypalStatus;
          changed = true;
        }
        if (data.dueDate) inv.dueDate = data.dueDate;
      } catch (error) {
        console.error(`Could not refresh invoice ${inv.paypalInvoiceId}:`, error);
      }
    }));

    if (changed) {
      saveInvoices();
      renderInvoices();
    }

    const anyActive = invoices.some((inv) => {
      const status = String(inv.paypalStatus || '').toUpperCase();
      return status !== 'PAID' && status !== 'MARKED_AS_PAID';
    });

    if (!anyActive && pollerId) {
      clearInterval(pollerId);
      pollerId = null;
    }
  }, 60000);
}

// Initialize invoice state and dashboard on page load.
loadInvoices();
renderInvoices();


function renderAiInsightCards(insights) {
  const resultBox = document.getElementById('ai-invoice-insights');

  if (!resultBox) return;

  // Define the four visual sections
  const sections = [
    {
      title: 'Your Money at a Glance',
      heading: 'YOUR MONEY AT A GLANCE',
      icon: '💰',
      className: 'money-overview'
    },
    {
      title: 'What Can You Expect?',
      heading: 'WHAT CAN YOU EXPECT?',
      icon: '📅',
      className: 'money-expectations'
    },
    {
      title: 'Things to Check',
      heading: 'THINGS TO CHECK',
      icon: '🔍',
      className: 'money-alerts'
    },
    {
      title: 'Smart Money Moves',
      heading: 'SMART MONEY MOVES',
      icon: '💡',
      className: 'money-advice'
    }
  ];

  // Find each section in Gemini's response
  const headingPattern =
    /(?:^|\n)\s*[1-4][.)]\s*(YOUR MONEY AT A GLANCE|WHAT CAN YOU EXPECT\??|THINGS TO CHECK|SMART MONEY MOVES)\s*/gi;

  const matches = [...insights.matchAll(headingPattern)];

  resultBox.replaceChildren();

  if (matches.length === 0) {
    resultBox.textContent = insights;
    return;
  }

  sections.forEach(section => {
    const match = matches.find(item =>
      item[1].toUpperCase().replace(/\?$/, '') ===
      section.heading.replace(/\?$/, '')
    );

    if (!match) return;

    const start = match.index + match[0].length;

    const nextMatch = matches.find(item =>
      item.index > match.index
    );

    const end = nextMatch ? nextMatch.index : insights.length;

    const sectionText = insights
      .slice(start, end)
      .trim();

    if (!sectionText) return;

    // Create the card
    const card = document.createElement('div');
    card.className =
      'ai-insight-panel ' + section.className;

    // Create the heading
    const header = document.createElement('div');
    header.className = 'ai-insight-header';

    const icon = document.createElement('span');
    icon.className = 'ai-insight-icon';
    icon.textContent = section.icon;

    const title = document.createElement('h3');
    title.textContent = section.title;

    header.append(icon, title);
    card.appendChild(header);

    // Add each paragraph separately
    const paragraphs = sectionText
      .split(/\n\s*\n/)
      .map(item => item.trim())
      .filter(Boolean);

    paragraphs.forEach(paragraph => {
      const content = document.createElement('p');
      content.className = 'ai-insight-text';
      content.textContent = paragraph;
      card.appendChild(content);
    });

    resultBox.appendChild(card);
  });
}
