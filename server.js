/* =============================================================
   server.js - GhostWallet Backend Server

   Routes available:
     GET  /api/health           - confirms the server is running
     GET  /api/paypal-test      - confirms PayPal Sandbox credentials work
     POST /api/create-order     - creates a PayPal Sandbox payment order
     POST /api/capture-order    - captures a PayPal order after buyer approval
     GET  /paypal-return        - PayPal redirects here after buyer approves
     GET  /paypal-cancel        - PayPal redirects here if buyer cancels

   To start: node server.js
   Then open: http://localhost:3000
   ============================================================= */


// --- STEP 1: LOAD ENVIRONMENT VARIABLES ------------------------------------
require('dotenv').config();


// --- STEP 2: IMPORT REQUIRED MODULES ---------------------------------------
const express = require('express');
const path    = require('path');


// --- STEP 3: CREATE THE EXPRESS APP ----------------------------------------
const app = express();


// --- STEP 4: CHOOSE THE PORT -----------------------------------------------
const PORT = process.env.PORT || 3000;


// --- STEP 5: MIDDLEWARE -----------------------------------------------------
app.use(express.json());


// --- STEP 6: SERVE THE FRONTEND FILES --------------------------------------
app.use(express.static(path.join(__dirname)));


// --- STEP 7: IN-MEMORY ORDER STORE ------------------------------------------
//
// When /api/create-order succeeds, we store the order details here.
// When /api/capture-order runs, it reads from here — NOT from the frontend.
// This is the key security boundary: the frontend cannot supply the item name
// or amount for a completed payment; only what the server stored counts.
//
// Structure: orderId (string) -> { itemName, amount, paymentType, createdAt }
//
// NOTE: This is an in-memory Map. It is cleared when the server restarts.
// A production app would use a database instead.
const pendingOrders = new Map();

// Track captured orders to prevent duplicate processing.
// If a browser somehow sends the same orderId twice, we reject the second.
const capturedOrders = new Set();

// Token cache for invoicing routes — avoids a round-trip OAuth call on every API request.
// getCachedPayPalToken() reads and writes this object.
const tokenCache = { token: null, expiresAt: 0 };


// --- INVOICING HELPER: getCachedPayPalToken() ----------------------------------
//
// Same OAuth flow as getPayPalAccessToken() but with a 60-second TTL cache.
// Used exclusively by the invoicing routes to avoid a round-trip on every call.
// The existing getPayPalAccessToken() function is NOT modified.
//
// Security rules:
//  - Reads credentials from process.env only
//  - Throws a plain Error on failure (never logs credentials)
//  - Returns only the token string; expiresAt stays in module-scope tokenCache

async function getCachedPayPalToken() {
  // Return the cached token if it has more than 60 seconds of life remaining
  if (tokenCache.token && Date.now() < tokenCache.expiresAt - 60_000) {
    return tokenCache.token;
  }

  const clientId     = process.env.PAYPAL_CLIENT_ID;
  const clientSecret = process.env.PAYPAL_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error('PayPal credentials are not configured. Check your .env file.');
  }

  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');

  let tokenResponse;
  try {
    tokenResponse = await fetch(
      'https://api-m.sandbox.paypal.com/v1/oauth2/token',
      {
        method: 'POST',
        headers: {
          'Authorization': `Basic ${basicAuth}`,
          'Content-Type':  'application/x-www-form-urlencoded',
        },
        body: 'grant_type=client_credentials',
      }
    );
  } catch (networkError) {
    throw new Error('Could not reach PayPal Sandbox. Check your internet connection.');
  }

  if (!tokenResponse.ok) {
    throw new Error(`PayPal token request failed (HTTP ${tokenResponse.status}). Check credentials in .env.`);
  }

  const data = await tokenResponse.json();

  // Cache the token with its expiry time
  tokenCache.token     = data.access_token;
  tokenCache.expiresAt = Date.now() + (data.expires_in * 1000);

  return tokenCache.token;
}


// --- STEP 8: SHARED HELPER - GET PAYPAL ACCESS TOKEN -----------------------
//
// Fetches a short-lived OAuth token from PayPal Sandbox.
// Security rules:
//   - Reads credentials from process.env only - never from parameters
//   - Returns only the token string; throws a plain Error on failure
//   - Error messages contain only HTTP status codes, never credentials

async function getPayPalAccessToken() {
  const clientId     = process.env.PAYPAL_CLIENT_ID;
  const clientSecret = process.env.PAYPAL_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error('PayPal credentials are not configured. Check your .env file.');
  }

  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');

  let tokenResponse;
  try {
    tokenResponse = await fetch(
      'https://api-m.sandbox.paypal.com/v1/oauth2/token',
      {
        method: 'POST',
        headers: {
          'Authorization': `Basic ${basicAuth}`,
          'Content-Type':  'application/x-www-form-urlencoded',
        },
        body: 'grant_type=client_credentials',
      }
    );
  } catch (networkError) {
    throw new Error('Could not reach PayPal Sandbox. Check your internet connection.');
  }

  if (!tokenResponse.ok) {
    throw new Error(`PayPal token request failed (HTTP ${tokenResponse.status}). Check credentials in .env.`);
  }

  const data = await tokenResponse.json();
  return data.access_token;
}


// --- STEP 9: HEALTH CHECK --------------------------------------------------
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'GhostWallet backend is running' });
});


// --- STEP 10: PAYPAL SANDBOX CONNECTION TEST --------------------------------
app.get('/api/paypal-test', async (req, res) => {
  try {
    await getPayPalAccessToken();
    console.log('[paypal-test] PayPal Sandbox authentication successful.');
    return res.json({ status: 'ok', message: 'PayPal Sandbox authentication successful' });
  } catch (err) {
    console.error('[paypal-test] Failed:', err.message);
    return res.status(401).json({ status: 'error', message: err.message });
  }
});


// --- STEP 11: CREATE A PAYPAL ORDER ----------------------------------------
//
// WARNING: TEMPORARY TEST ENDPOINT - NOT PRODUCTION-READY
// This endpoint accepts the amount from the frontend.
// In production, prices must come from a server-side database.
// The $100 USD hard limit is a safety guardrail for this demo only.

const MAX_AMOUNT_USD = 100.00;

app.post('/api/create-order', async (req, res) => {

  const { amount, currency, itemName, paymentType } = req.body;

  // Validate inputs
  if (!itemName || typeof itemName !== 'string' || itemName.trim() === '') {
    return res.status(400).json({ status: 'error', message: 'itemName is required and must be a non-empty string.' });
  }
  if (paymentType !== 'goal' && paymentType !== 'purchase') {
    return res.status(400).json({ status: 'error', message: 'paymentType must be either "goal" or "purchase".' });
  }
  if (!currency || typeof currency !== 'string') {
    return res.status(400).json({ status: 'error', message: 'currency is required (use "USD" for this Sandbox test).' });
  }
  const numericAmount = parseFloat(amount);
  if (isNaN(numericAmount) || numericAmount <= 0) {
    return res.status(400).json({ status: 'error', message: 'amount must be a positive number.' });
  }
  if (numericAmount > MAX_AMOUNT_USD) {
    return res.status(400).json({ status: 'error', message: `This test endpoint only accepts amounts up to $${MAX_AMOUNT_USD.toFixed(2)} USD.` });
  }

  const formattedAmount = numericAmount.toFixed(2);
  const safeItemName   = itemName.trim().slice(0, 127);

  // Get access token
  let accessToken;
  try {
    accessToken = await getPayPalAccessToken();
  } catch (err) {
    console.error('[create-order] Could not obtain PayPal token:', err.message);
    return res.status(502).json({ status: 'error', message: 'Could not connect to PayPal Sandbox. ' + err.message });
  }

  // Build the order payload
  const orderPayload = {
    intent: 'CAPTURE',
    purchase_units: [{
      description: safeItemName,
      amount: {
        currency_code: currency.toUpperCase(),
        value:         formattedAmount,
      },
    }],
    application_context: {
      brand_name:          'GhostWallet',
      landing_page:        'NO_PREFERENCE',
      shipping_preference: 'NO_SHIPPING',
      // After the buyer approves, PayPal redirects to /paypal-return
      // After the buyer cancels, PayPal redirects to /paypal-cancel
      return_url: `http://localhost:${PORT}/paypal-return`,
      cancel_url: `http://localhost:${PORT}/paypal-cancel`,
    },
  };

  // Call the PayPal Orders v2 API
  let orderResponse;
  try {
    orderResponse = await fetch(
      "https://api-m.sandbox.paypal.com/v2/checkout/orders",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: JSON.stringify(orderPayload),
      },
    );
  } catch (networkError) {
    console.error('[create-order] Network error calling PayPal Orders API:', networkError.message);
    return res.status(502).json({ status: 'error', message: 'Network error while creating the PayPal order.' });
  }

  if (!orderResponse.ok) {
    let errorSummary = `HTTP ${orderResponse.status}`;
    try {
      const errorBody = await orderResponse.json();
      if (errorBody.name) errorSummary += ` - ${errorBody.name}`;
    } catch (_) {}
    console.error('[create-order] PayPal order creation failed:', errorSummary);
    return res.status(502).json({ status: 'error', message: `PayPal could not create the order (${errorSummary}).` });
  }

  const orderData   = await orderResponse.json();
  const orderId     = orderData.id;
  const approvalUrl = orderData.links?.find(link => link.rel === 'approve')?.href;

  if (!orderId || !approvalUrl) {
    console.error('[create-order] PayPal response missing id or approval link.');
    return res.status(502).json({ status: 'error', message: 'PayPal returned an unexpected response.' });
  }

  // --- Store order details server-side for secure capture later ---
  // The frontend never gets to supply these values for the capture step.
  pendingOrders.set(orderId, {
    itemName:    safeItemName,
    amount:      numericAmount,   // stored as a number
    currency:    currency.toUpperCase(),
    paymentType: paymentType,
    createdAt:   new Date().toISOString(),
  });

  console.log(`[create-order] Order created and stored. ID: ${orderId} | item: ${safeItemName} | amount: ${formattedAmount}`);

  return res.status(201).json({
    status:      'ok',
    orderId:     orderId,
    approvalUrl: approvalUrl,
  });
});


// --- STEP 12: PAYPAL RETURN PAGE -------------------------------------------
//
// PayPal redirects the buyer here after they approve the payment.
// The URL contains ?token=ORDER_ID&PayerID=...
//
// We serve a simple HTML page that:
//   1. Shows a "Processing..." message immediately
//   2. Runs a script that calls POST /api/capture-order
//   3. On success, tells app.js to record the purchase and shows confirmation
//   4. On failure, shows a clear error with a back link

app.get('/paypal-return', (req, res) => {
  const orderId = req.query.token;

  if (!orderId) {
    return res.status(400).send(`
      <html><body style="font-family:sans-serif;background:#0b0f1e;color:#f1f5f9;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;">
        <div style="text-align:center;padding:2rem;">
          <p style="font-size:1.2rem;">&#10060; Missing order ID. <a href="/" style="color:#0ea5e9;">Return to wallet</a></p>
        </div>
      </body></html>`);
  }

  // Serve an inline page that immediately posts to /api/capture-order.
  // Using a script in the page (not a redirect) so we can handle errors gracefully.
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Processing Payment - GhostWallet</title>
  <style>
    body { font-family: 'Segoe UI', sans-serif; background: #0b0f1e; color: #f1f5f9;
           display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; }
    .card { background: #131929; border: 1px solid #1e2d45; border-radius: 12px;
            padding: 2rem 2.5rem; text-align: center; max-width: 420px; width: 90%; }
    h2 { margin: 0 0 0.75rem; }
    p  { color: #94a3b8; margin: 0.5rem 0; }
    .spinner { width: 40px; height: 40px; border: 4px solid #1e2d45;
               border-top-color: #0ea5e9; border-radius: 50%;
               animation: spin 0.8s linear infinite; margin: 1rem auto; }
    @keyframes spin { to { transform: rotate(360deg); } }
    a { color: #0ea5e9; }
    .success { color: #10b981; font-size: 1.1rem; }
    .error   { color: #ef4444; font-size: 1rem; }
  </style>
</head>
<body>
<div class="card" id="card">
  <div class="spinner" id="spinner"></div>
  <h2>Processing your payment&hellip;</h2>
  <p>Please do not close this page.</p>
</div>
<script>
// This script runs as soon as the page loads.
// It posts the order ID to /api/capture-order and handles the result.
(async function() {
  const orderId = ${JSON.stringify(orderId)};
  const card    = document.getElementById('card');
  const spinner = document.getElementById('spinner');

  try {
    const res  = await fetch('/api/capture-order', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ orderId }),
    });
    const data = await res.json();

    spinner.style.display = 'none';

    if (res.ok && data.status === 'ok') {
      // Payment confirmed — store the verified purchase data in sessionStorage
      // so app.js can pick it up when we navigate back to the wallet
      sessionStorage.setItem('paypal_confirmed', JSON.stringify({
        desc:   data.itemName,
        amount: data.amount,
      }));
      card.innerHTML =
        '<p style="font-size:2rem">&#x2705;</p>' +
        '<h2 class="success">Payment Confirmed!</h2>' +
        '<p>' + escHtml(data.itemName) + '</p>' +
        '<p style="color:#0ea5e9;font-size:1.1rem">Amount: ' + escHtml(String(data.amount)) + ' ' + escHtml(data.currency) + '</p>' +
        '<p style="margin-top:1rem"><a href="/">Return to GhostWallet to see your updated history</a></p>';
    } else {
      card.innerHTML =
        '<p style="font-size:2rem">&#x274C;</p>' +
        '<h2 class="error">Payment could not be completed</h2>' +
        '<p>' + escHtml(data.message || 'Unknown error') + '</p>' +
        '<p style="margin-top:1rem"><a href="/">Return to GhostWallet</a></p>';
    }
  } catch (err) {
    spinner.style.display = 'none';
    card.innerHTML =
      '<p style="font-size:2rem">&#x274C;</p>' +
      '<h2 class="error">Network Error</h2>' +
      '<p>Could not reach the server. Is it still running?</p>' +
      '<p style="margin-top:1rem"><a href="/">Return to GhostWallet</a></p>';
  }

  // Minimal HTML escape to safely display server-returned text
  function escHtml(str) {
    return String(str)
      .replace(/&/g,'&amp;').replace(/</g,'&lt;')
      .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }
})();
</script>
</body>
</html>`);
});


// --- STEP 13: PAYPAL CANCEL PAGE -------------------------------------------
//
// PayPal redirects the buyer here if they click "Cancel" on the payment page.
// No purchase is recorded. We just tell them and offer a link back.

app.get('/paypal-cancel', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Payment Cancelled - GhostWallet</title>
  <style>
    body { font-family: 'Segoe UI', sans-serif; background: #0b0f1e; color: #f1f5f9;
           display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; }
    .card { background: #131929; border: 1px solid #1e2d45; border-radius: 12px;
            padding: 2rem 2.5rem; text-align: center; max-width: 420px; width: 90%; }
    a { color: #0ea5e9; }
  </style>
</head>
<body>
<div class="card">
  <p style="font-size:2rem">&#x1F6AB;</p>
  <h2>Payment Cancelled</h2>
  <p style="color:#94a3b8">No charge was made. Your wallet is unchanged.</p>
  <p style="margin-top:1rem"><a href="/">Return to GhostWallet</a></p>
</div>
</body>
</html>`);
});


// --- STEP 14: CAPTURE A PAYPAL ORDER ---------------------------------------
//
// Called by the /paypal-return page script (POST from the browser).
// This is where we verify the payment actually completed.
//
// Security rules enforced here:
//   - orderId comes from the browser, but the item name and amount come from
//     pendingOrders (set server-side in /api/create-order) - never from the browser
//   - We only record a purchase when PayPal's capture response status is "COMPLETED"
//   - Duplicate capture attempts are rejected via capturedOrders Set
//   - The raw PayPal response is never forwarded to the browser

app.post('/api/capture-order', async (req, res) => {

  // --- 14a. Extract and validate the order ID ---
  const { orderId } = req.body;
  if (!orderId || typeof orderId !== 'string' || orderId.trim() === '') {
    return res.status(400).json({ status: 'error', message: 'orderId is required.' });
  }

  // --- 14b. Reject duplicate capture attempts ---
  // If this order was already captured, return success with the original data
  // but do NOT process again (prevents double wallet entries)
  if (capturedOrders.has(orderId)) {
    console.warn(`[capture-order] Duplicate capture attempt for order ${orderId} - rejected`);
    return res.status(409).json({ status: 'error', message: 'This order has already been captured.' });
  }

  // --- 14c. Look up the server-side order data ---
  // If the order isn't in pendingOrders, either it was never created through
  // our server, or the server restarted and lost it. Either way we refuse.
  const orderData = pendingOrders.get(orderId);
  if (!orderData) {
    console.warn(`[capture-order] Order ${orderId} not found in pending store`);
    return res.status(404).json({ status: 'error', message: 'Order not found. It may have expired or was not created through this server.' });
  }

  // --- 14d. Get a PayPal access token ---
  let accessToken;
  try {
    accessToken = await getPayPalAccessToken();
  } catch (err) {
    console.error('[capture-order] Could not obtain PayPal token:', err.message);
    return res.status(502).json({ status: 'error', message: 'Could not connect to PayPal Sandbox.' });
  }

  // --- 14e. Call the PayPal Orders v2 Capture API ---
  // This is the call that actually moves the money in Sandbox.
  let captureResponse;
  try {
    captureResponse = await fetch(
      `https://api-m.sandbox.paypal.com/v2/checkout/orders/${orderId}/capture`,
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type':  'application/json',
          // Idempotency key: PayPal uses this to de-duplicate requests on their end
          'PayPal-Request-Id': `capture-${orderId}`,
        },
        // Body must be empty JSON object for capture
        body: JSON.stringify({}),
      }
    );
  } catch (networkError) {
    console.error('[capture-order] Network error calling PayPal Capture API:', networkError.message);
    return res.status(502).json({ status: 'error', message: 'Network error while capturing the PayPal order.' });
  }

  // --- 14f. Check the HTTP status from PayPal ---
  if (!captureResponse.ok) {
    let errorSummary = `HTTP ${captureResponse.status}`;
    try {
      const errorBody = await captureResponse.json();
      if (errorBody.name) errorSummary += ` - ${errorBody.name}`;
    } catch (_) {}
    console.error('[capture-order] PayPal capture failed:', errorSummary);
    return res.status(502).json({ status: 'error', message: `PayPal capture failed (${errorSummary}).` });
  }

  // --- 14g. Parse the capture response and verify COMPLETED status ---
  // PayPal's capture response includes a status field.
  // Only "COMPLETED" means the money actually moved.
  // "PENDING" or anything else means we must NOT record a purchase.
  let captureData;
  try {
    captureData = await captureResponse.json();
  } catch (_) {
    console.error('[capture-order] Could not parse PayPal capture response');
    return res.status(502).json({ status: 'error', message: 'Could not parse PayPal response.' });
  }

  const captureStatus = captureData.status;
  console.log(`[capture-order] PayPal capture status for ${orderId}: ${captureStatus}`);

  if (captureStatus !== 'COMPLETED') {
    // Payment is pending, failed, or in an unexpected state — do NOT record it
    console.warn(`[capture-order] Non-completed status "${captureStatus}" for order ${orderId} - not recording purchase`);
    return res.status(402).json({
      status:  'error',
      message: `Payment status is "${captureStatus}", not COMPLETED. Purchase not recorded.`,
    });
  }

  // --- 14h. Mark as captured to prevent duplicate processing ---
  capturedOrders.add(orderId);
  pendingOrders.delete(orderId);  // clean up pending store

  // --- 14i. Return ONLY the server-verified purchase details ---
  // The frontend records the purchase using these values, not what it sent originally.
  // The access token and raw PayPal response are never returned.
  console.log(`[capture-order] COMPLETED. Returning verified data for: ${orderData.itemName} / ${orderData.amount} ${orderData.currency}`);

  return res.json({
    status:   'ok',
    itemName: orderData.itemName,
    amount:   orderData.amount,
    currency: orderData.currency,
  });
});


// --- INVOICING: CREATE AND SEND INVOICE ------------------------------------
//
// POST /api/invoices/create
// Validates input, creates a draft PayPal invoice, then sends it.
// The invoicer email always comes from process.env — never from the request body.
//
// Request body: { clientName, clientEmail, description, amount, currency, dueDate }
// Success response: { status: 'ok', invoiceId, paypalStatus: 'SENT' }
// Partial response: { status: 'draft', invoiceId, paypalStatus: 'DRAFT', message }
// Error responses: HTTP 400 (validation), HTTP 502 (PayPal errors)





    
app.post('/api/ai/invoice-insights', async (req, res) => {
  try {
    const { invoices, financialSummary } = req.body;

    if (!Array.isArray(invoices) || invoices.length === 0) {
      return res.status(400).json({
        status: 'error',
        message: 'No invoice records available for analysis.'
      });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

    if (!apiKey) {
      return res.status(500).json({
        status: 'error',
        message: 'Gemini API key is not configured.'
      });
    }

    const invoiceData = invoices.map(inv => ({
      clientName: inv.clientName,
      description: inv.description,
      amount: inv.amount,
      currency: inv.currency,
      dueDate: inv.dueDate,
      status: inv.paypalStatus
    }));

    


const prompt = `
  You are GhostWallet's witty, friendly and intelligent
  personal finance companion.

  Your job is to help users understand their money,
  make smarter financial decisions and enjoy the experience.

  Analyse the provided USD invoice records and
  calculated financial summary.

  FINANCIAL SUMMARY:
  ${JSON.stringify(financialSummary)}

  INVOICE RECORDS:
  ${JSON.stringify(invoiceData)}

  Write your response using exactly these four sections:

  1. YOUR MONEY AT A GLANCE
  Explain:
  - Total money successfully received.
  - Total money still waiting to be paid.
  - Total overdue amount.

  Make the numbers easy to understand.

  2. WHAT CAN YOU EXPECT?
  Explain:
  - How much money could arrive by month-end.
  - Which clients have payments coming up.
  - Their amounts and due dates.

  Clearly remind users that expected payments
  are not received money and are not guaranteed.

  3. THINGS TO CHECK
  Act like an intelligent financial detective.

  Look for:
  - Possible duplicate invoices.
  - Unusual payment patterns.
  - Upcoming or overdue payments.
  - Anything that deserves the user's attention.

  Explain WHY something matters and WHAT the user
  should do about it.

  Use playful phrases occasionally, such as
  "Invoice déjà vu!" or "Something deserves a second look!"

  Do not invent problems.
  If everything looks normal, say something positive
  instead of creating unnecessary warnings.

  4. SMART MONEY MOVES
  Act like a practical and creative money coach.

  Give 2 or 3 personalised financial ideas based
  on the actual invoice information.

  Ideas may include:
  - Setting aside a small percentage of RECEIVED money
    for learning, personal growth or emergency savings.
  - Planning spending around confirmed income.
  - Building a simple savings habit.
  - Keeping a buffer for unexpected expenses.
  - Improving payment collection habits when relevant.

  Make suggestions specific and explain their benefit.

  You may calculate a suggested savings amount using
  a percentage of RECEIVED money only.
  Clearly label it as a suggestion, not an existing saving.

  Add a little humour and personality.
  For example:
  "Your future self called. It wants a savings fund!"
  "Don't spend money that hasn't RSVP'd to your account!"

  Do not give generic advice just to fill the section.
  Never recommend spending money that has not arrived.

  IMPORTANT FINANCIAL RULES:
  - Use the financial summary as the source of truth
    for all financial totals.
  - Never invent or change invoice amounts.
  - Never treat outstanding payments as received.
  - Never describe expected income as guaranteed.
  - Analyse USD invoices only.
  - Do not claim an invoice is duplicated without evidence.
  - Do not assume the user has no expenses or debts.
  - Do not make unsupported financial assumptions.

  WRITING STYLE:
  - Use simple, conversational English.
  - Be clever, warm, engaging and occasionally humorous.
  - Avoid corporate language and accounting jargon.
  - Keep sentences short and useful.
  - Do not sound like a formal financial report.
  - Use emojis naturally, but do not overuse them.
  - Do not use Markdown symbols such as # or **.
  - Start each heading on a new line.
  - Leave a blank line between sections.
  - Put each point on its own paragraph.
  - Keep the response concise and visually readable.
  - Do not add greetings or unnecessary introductions.
`;




    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          contents: [{
            parts: [{ text: prompt }]
          }]
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error('[Gemini Insights] Error:', data);
      return res.status(response.status).json({
        status: 'error',
        message: data.error?.message || 'Gemini analysis failed.'
      });
    }

    const insights = data.candidates?.[0]?.content?.parts?.[0]?.text;

    if (!insights) {
      return res.status(500).json({
        status: 'error',
        message: 'Gemini did not generate invoice insights.'
      });
    }

    res.json({
      status: 'success',
      insights
    });

  } catch (error) {
    console.error('[Gemini Insights] Error:', error.message);

    res.status(500).json({
      status: 'error',
      message: 'Unable to generate invoice insights.'
    });
  }
});



app.post('/api/invoices/create', async (req, res) => {
  // --- Validate inputs -------------------------------------------------------
  const { clientName, clientEmail, description, amount, currency, dueDate } = req.body;

  if (!clientName || typeof clientName !== 'string' || clientName.trim() === '') {
    return res.status(400).json({ status: 'error', message: 'clientName is required.' });
  }
  if (!clientEmail || typeof clientEmail !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail.trim())) {
    return res.status(400).json({ status: 'error', message: 'A valid clientEmail is required.' });
  }
  if (!description || typeof description !== 'string' || description.trim() === '') {
    return res.status(400).json({ status: 'error', message: 'description is required.' });
  }
  const numericAmount = parseFloat(amount);
  if (isNaN(numericAmount) || numericAmount <= 0) {
    return res.status(400).json({ status: 'error', message: 'amount must be a positive number.' });
  }
  const allowedCurrencies = ['USD', 'EUR', 'GBP'];
  if (!currency || !allowedCurrencies.includes(String(currency).toUpperCase())) {
    return res.status(400).json({ status: 'error', message: `currency must be one of: ${allowedCurrencies.join(', ')}.` });
  }
  if (!dueDate || typeof dueDate !== 'string') {
    return res.status(400).json({ status: 'error', message: 'dueDate is required (ISO date string, e.g. 2025-12-31).' });
  }
  const todayUTC = new Date().toISOString().slice(0, 10);
  if (dueDate < todayUTC) {
    return res.status(400).json({ status: 'error', message: 'dueDate must be today or a future date.' });
  }

  const invoicerEmail = process.env.PAYPAL_INVOICER_EMAIL;
  if (!invoicerEmail) {
    console.error('[invoices/create] PAYPAL_INVOICER_EMAIL is not set in .env');
    return res.status(500).json({ status: 'error', message: 'Server invoicer email is not configured. Set PAYPAL_INVOICER_EMAIL in .env.' });
  }

  // Sanitise inputs for use in the PayPal payload
  const safeClientName  = clientName.trim().slice(0, 300);
  const safeEmail       = clientEmail.trim();
  const safeDescription = description.trim().slice(0, 1000);
  const safeCurrency    = String(currency).toUpperCase();
  const formattedAmount = numericAmount.toFixed(2);

  // --- Get a PayPal access token (cached) ------------------------------------
  let accessToken;
  try {
    accessToken = await getCachedPayPalToken();
  } catch (err) {
    console.error('[invoices/create] Could not obtain PayPal token:', err.message);
    return res.status(502).json({ status: 'error', message: 'Could not connect to PayPal Sandbox. ' + err.message });
  }

  // --- Build the PayPal Invoicing v2 payload ----------------------------------
  // Structure per PayPal Invoicing v2 API:
  //   POST https://api-m.sandbox.paypal.com/v2/invoicing/invoices
  //
  // The invoicer.email_address is ALWAYS from process.env — never from the request.
  const invoicePayload = {
    detail: {
      currency_code: safeCurrency,
      payment_term: {
        due_date: dueDate,
      },
      note: 'Thank you for your business.',
    },
    invoicer: {
      email_address: invoicerEmail,
    },
  primary_recipients: [
  {
    billing_info: {
      email_address: safeEmail,
    },
  },
],
    items: [
      {
        name:     safeDescription,
        quantity: '1',
        unit_of_measure: 'AMOUNT',
        unit_amount: {
          currency_code: safeCurrency,
          value:         formattedAmount,
        },
      },
    ],
  };

  // --- Create the draft invoice ----------------------------------------------
  let createResponse;
  try {
    createResponse = await fetch(
      'https://api-m.sandbox.paypal.com/v2/invoicing/invoices',
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type':  'application/json',
        },
        body: JSON.stringify(invoicePayload),
      }
    );
  } catch (networkError) {
    console.error('[invoices/create] Network error calling PayPal Invoicing API:', networkError.message);
    return res.status(502).json({ status: 'error', message: 'Network error while creating the PayPal invoice.' });
  }
  
console.log('[PayPal Create] HTTP Status:', createResponse.status);
console.log('[PayPal Create] Content-Type:', createResponse.headers.get('content-type'));

if (!createResponse.ok) {
  let errorSummary = `HTTP ${createResponse.status}`;
  try {
    const errorBody = await createResponse.json();
    if (errorBody.name) errorSummary += ` - ${errorBody.name}`;
  } catch (_) {}

  console.error('[invoices/create] PayPal invoice creation failed:', errorSummary);
  return res.status(502).json({
    status: 'error',
    message: `PayPal could not create the invoice (${errorSummary}). Check server logs.`
  });
}

// Read the PayPal response only once
const createData = await createResponse.json();

console.log('[PayPal Create] rel:', createData.rel);
console.log('[PayPal Create] href:', createData.href);
console.log('[PayPal Create] Response keys:', Object.keys(createData));
console.log('[PayPal Create] Invoice ID:', createData.id);
console.log('[PayPal Create] Links:', createData.links);

// Extract invoice ID
let invoiceId = createData.id;

if (!invoiceId && typeof createData.href === 'string') {
  const match = createData.href.match(/\/invoices\/([^/?#]+)/);
  if (match) invoiceId = match[1];
}

if (!invoiceId && Array.isArray(createData.links)) {
  const selfLink = createData.links.find(link => link.rel === 'self');
  if (selfLink?.href) {
    const match = selfLink.href.match(/\/invoices\/([^/?#]+)/);
    if (match) invoiceId = match[1];
  }
}

if (!invoiceId) {
  console.error('[invoices/create] Could not extract invoice ID from PayPal response.');
  return res.status(502).json({
    status: 'error',
    message: 'PayPal created a response but the invoice ID could not be extracted.'
  });
}

console.log(`[invoices/create] Draft created. Invoice ID: ${invoiceId}`);


  
// --- Send the invoice to the client ---
const sendResponse = await fetch(
  `https://api-m.sandbox.paypal.com/v2/invoicing/invoices/${invoiceId}/send`,
  {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    body: JSON.stringify({
      send_to_invoicer: false,
      send_to_recipient: true,
    }),
  }
);

if (!sendResponse.ok) {
  const errorText = await sendResponse.text();

let errorBody;

try {
  errorBody = JSON.parse(errorText);
} catch (_) {
  errorBody = errorText;
}

console.error('[PayPal Send] HTTP Status:', sendResponse.status);
console.error('[PayPal Send] Full error response:', errorBody);

let errorSummary = `HTTP ${sendResponse.status}`;

if (errorBody && typeof errorBody === 'object') {
  if (errorBody.name) errorSummary += ` - ${errorBody.name}`;
  if (errorBody.message) errorSummary += ` - ${errorBody.message}`;
}

console.error('[invoices/create] PayPal send invoice failed:', errorSummary);

return res.status(502).json({
  status: 'draft',
  invoiceId,
  paypalStatus: 'DRAFT',
  message: `Invoice was created as a draft but could not be sent (${errorSummary}).`,
});
}
// --- Success ---
console.log(`[invoices/create] Invoice sent successfully. ID: ${invoiceId}`);

return res.json({
  status: 'ok',
  invoiceId,
  paypalStatus: 'SENT',
});
});



// --- INVOICING: GET INVOICE STATUS -----------------------------------------
//
// GET /api/invoices/:invoiceId/status
// Fetches the current status of a PayPal invoice by its ID.
// Used by the frontend Status_Poller to check for payment updates.
//
// Response: { status: 'ok', paypalStatus, dueDate }
// Error responses: HTTP 404 (not found on PayPal), HTTP 502 (other PayPal errors)

app.get('/api/invoices/:invoiceId/status', async (req, res) => {
  const { invoiceId } = req.params;

  if (!invoiceId || invoiceId.trim() === '') {
    return res.status(400).json({ status: 'error', message: 'invoiceId is required.' });
  }

  let accessToken;
  try {
    accessToken = await getCachedPayPalToken();
  } catch (err) {
    console.error('[invoices/status] Could not obtain PayPal token:', err.message);
    return res.status(502).json({ status: 'error', message: 'Could not connect to PayPal Sandbox.' });
  }

  let invoiceResponse;
  try {
    invoiceResponse = await fetch(
      `https://api-m.sandbox.paypal.com/v2/invoicing/invoices/${invoiceId}`,
      {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type':  'application/json',
        },
      }
    );
  } catch (networkError) {
    console.error('[invoices/status] Network error calling PayPal:', networkError.message);
    return res.status(502).json({ status: 'error', message: 'Network error while fetching invoice status.' });
  }

  if (invoiceResponse.status === 404) {
    return res.status(404).json({ status: 'error', message: `Invoice ${invoiceId} was not found on PayPal Sandbox.` });
  }

  if (!invoiceResponse.ok) {
    console.error(`[invoices/status] PayPal returned HTTP ${invoiceResponse.status} for invoice ${invoiceId}`);
    return res.status(502).json({ status: 'error', message: `Could not retrieve invoice status (HTTP ${invoiceResponse.status}).` });
  }

  let invoiceData;
  try {
    invoiceData = await invoiceResponse.json();
  } catch (_) {
    console.error('[invoices/status] Could not parse PayPal response');
    return res.status(502).json({ status: 'error', message: 'Could not parse PayPal invoice response.' });
  }

  const paypalStatus = invoiceData.status || 'UNKNOWN';
  const dueDate = invoiceData.detail?.payment_term?.due_date || null;

  console.log(`[invoices/status] Invoice ${invoiceId}: status=${paypalStatus}, dueDate=${dueDate}`);

  return res.json({
    status:      'ok',
    paypalStatus,
    dueDate,
  });
});


app.get('/api/ai-test', async (req, res) => {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    const model = process.env.GEMINI_MODEL || 'gemini-3.8-flash';

    if (!apiKey) {
      return res.status(500).json({
        status: 'error',
        message: 'Gemini API key is missing'
      });
    }

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          contents: [{
            parts: [{
              text: 'Reply with exactly: GhostWallet Gemini connection successful!'
            }]
          }]
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error('[Gemini Test] Error:', data);
      return res.status(response.status).json({
        status: 'error',
        message: data.error?.message || 'Gemini request failed'
      });
    }

    res.json({
      status: 'success',
      message: data.candidates?.[0]?.content?.parts?.[0]?.text
    });

  } catch (error) {
    console.error('[Gemini Test] Error:', error.message);
    res.status(500).json({
      status: 'error',
      message: 'Could not connect to Gemini'
    });
  }
});


// --- STEP 15: START THE SERVER ---------------------------------------------
app.listen(PORT, () => {
  console.log('-----------------------------------------');
  console.log('  👻 GhostWallet server is running');
  console.log(`  Open in browser:   http://localhost:${PORT}`);
  console.log(`  Health check:      http://localhost:${PORT}/api/health`);
  console.log(`  PayPal test:       http://localhost:${PORT}/api/paypal-test`);
  console.log(`  Create order:      POST http://localhost:${PORT}/api/create-order`);
  console.log(`  Capture order:     POST http://localhost:${PORT}/api/capture-order`);
  console.log('-----------------------------------------');
});