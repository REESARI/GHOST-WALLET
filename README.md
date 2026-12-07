# 👻 GhostWallet: Money With a Mission

**An AI-powered personal finance and payment management application that helps users make smarter decisions with their money.**

## 💡 Problem Statement

People often spend money impulsively without realizing that they may be using funds reserved for important personal goals, such as education, skill development, and personal growth.

Managing savings, tracking payments, and staying on top of outstanding invoices can also become difficult without a clear financial overview.

## 🚀 Our Solution

GhostWallet combines goal-based savings management, payment integration, invoice tracking, and AI-powered financial insights in one application.

It helps users protect money reserved for their goals, monitor their spending, manage invoices, and understand their financial position more effectively.

## ✨ Key Features

- **Goal-Based Savings:** Create personal goals with savings targets and track reserved funds.
- **Spending Protection:** Calculate available funds and receive warnings when a purchase could affect reserved money.
- **PayPal Payment Integration:** Create and complete payments using PayPal Sandbox.
- **Invoice Management:** Create and send invoices, then track their payment statuses.
- **Financial Dashboard:** View received payments, outstanding amounts, overdue invoices, and financial summaries.
- **Cash Flow Visualization:** Explore projected incoming payments through interactive charts.
- **AI-Powered Financial Insights:** Use Google Gemini to identify noteworthy invoice patterns, understand expected income, and receive practical money-management suggestions.

## 🛠️ Technology Stack

| Category | Technologies |
|---|---|
| Frontend | HTML5, CSS3, JavaScript |
| Backend | Node.js, Express.js |
| Payment Integration | PayPal REST APIs (Orders API and Invoicing API) |
| Artificial Intelligence | Google Gemini API |
| Data Visualization | Chart.js |
| Client-Side Storage | Browser LocalStorage |
| Environment Configuration | dotenv |
| API Testing | Postman |
| Version Control | Git, GitHub |

## ⚙️ How It Works

1. Users create personal savings goals and reserve money for them.
2. GhostWallet calculates the amount available for spending.
3. Users can make test payments through PayPal Sandbox.
4. Users create and send invoices through the PayPal Invoicing API.
5. Invoice information and payment statuses are displayed in the financial dashboard.
6. Gemini analyses available invoice information and generates financial observations and suggestions.

## 🎯 Target Users

- Students
- Fresh graduates
- Freelancers and independent professionals
- Individuals interested in developing better financial habits

## 🖥️ Getting Started

### Prerequisites

- Node.js
- npm
- PayPal Developer account with Sandbox credentials
- Google Gemini API key

### Installation

1. Clone the repository:

   ```bash
   git clone https://github.com/REESARI/GHOST-WALLET.git
   ```

2. Navigate to the project directory:

   ```bash
   cd GHOST-WALLET
   ```

3. Install dependencies:

   ```bash
   npm install
   ```

4. Create a `.env` file in the project root and configure the required PayPal Sandbox and Gemini API credentials.

5. Start the application:

   ```bash
   npm start
   ```

6. Open your browser and visit:

   ```text
   http://localhost:3000
   ```

## 🔐 Security & Development Notes

- PayPal transactions are tested using the Sandbox environment.
- API credentials are stored in environment variables and should never be committed to GitHub.
- Browser LocalStorage is used for local application data.
- Financial insights depend on the availability of the Gemini API.

## 🌱 Future Enhancements

- Persistent cloud database integration.
- User authentication and individual financial profiles.
- More advanced financial analytics and personalized goal tracking.
- Improved AI availability and insight generation.

## ❤️ Project Vision

**Your money should have a mission, not just a destination.**

GhostWallet encourages intentional spending, goal-oriented saving, and smarter financial decisions.