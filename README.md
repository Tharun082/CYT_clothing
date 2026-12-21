# CYT_clothing — Custom DTF T Shirt Studio

Static, offline-ready streetwear storefront & interactive DTF customizer with Front, Back, and Sleeve preview, PNG mockup export, `localStorage` cart persistence, and validated WhatsApp ordering.

## Folder Structure

- `index.html` — Main website entry point
- `404.html` — Branded 404 page
- `robots.txt` — Search engine crawler rules
- `cyt_clothing_custom_dtf_t_shirt_studio.html` — Redirects old links to `index.html`
- `assets/styles.css` — Self-contained static CSS (no Tailwind Play CDN)
- `assets/icons.js` — Local inline SVG icons (no external icon CDN)
- `assets/data.js` — Prices, sizes, colors, placements, original drops & store policies
- `assets/app.js` — Studio, upload validation, PNG export, cart & WhatsApp checkout logic

## Open Locally

Double-click `index.html` in File Explorer. No Node.js, Python, or build step is required.

## Publish Free as a Live Website

1. **Netlify Drop (fastest, ~1 minute):**
   - Go to https://app.netlify.com/drop
   - Drag and drop this entire `website 1` folder onto the page.
   - Netlify gives you a live HTTPS URL instantly (you can connect a custom domain like `cytclothing.in` later).
2. **GitHub Pages:**
   - Upload these files to a public GitHub repository.
   - Open **Settings → Pages → Deploy from branch → `main` / `/ (root)`**.
3. **Cloudflare Pages / Vercel:**
   - Import the folder or GitHub repository with no build command and output directory set to `.` (root).

## Customize Store Details

Edit `assets/data.js` to change:
- `BASE_PRICE`, `FREE_SHIPPING_THRESHOLD`, `STANDARD_SHIPPING_FEE`
- `WHATSAPP_NUMBER` (country code + digits, no `+` or spaces)
- `TEE_COLORS`, `SIZES`, `PLACEMENTS`, `PRESET_GRAPHICS`, `GALLERY_ITEMS`, and `POLICIES`

Edit `index.html` footer to update email, phone display text, or Instagram URL.

## Send Actual Product Images Automatically Through WhatsApp

A static `wa.me` link cannot attach image files directly. This project includes a ready-to-deploy **WhatsApp Business Cloud API** serverless function at `api/send-whatsapp-order.js` that sends the **actual Order Sheet PNG + uploaded artwork photos** straight to your WhatsApp number automatically.

1. Deploy this folder to **Vercel**.
2. Create a Meta Developer app with **WhatsApp Business Cloud API** enabled and copy your **Permanent Access Token** and **Phone Number ID**.
3. In **Vercel → Project Settings → Environment Variables**, add:
   - `WHATSAPP_TOKEN` — your Meta access token
   - `WHATSAPP_PHONE_NUMBER_ID` — your Meta Phone Number ID
   - `WHATSAPP_TO_NUMBER` — `918973068736` (receiver number, no `+` or spaces)
4. In `assets/data.js`, set:
   ```js
   const WHATSAPP_API_ENDPOINT = '/api/send-whatsapp-order';
   ```
Until `WHATSAPP_API_ENDPOINT` is configured, mobile browsers automatically use the native Share Sheet (image + text) and desktop copies/downloads the PNG and opens WhatsApp with the order text.
