# Pathibhara Management Nepal

Website for an accounting, tax and digital marketing firm in Nepal. The whole site is one page, `index.html`. On Vercel it also uses one server function, `api/pmn.js`.

## What's in it

- Home, services, digital marketing (services and packages), About us and Contact us sections
- Nepal personal income tax calculator, docked at the bottom of the screen
- VAT bill portal: clients sign in, enter sales and purchase bills, and attach bill photos
- Staff dashboard: customer records, website enquiries, client and staff registration, compliance checklist, VAT clients with Excel export, income and expense ledgers, and a profit and loss report

## Where data goes

- **On Vercel**, client accounts, VAT submissions and bill photos are saved through `api/pmn.js` in Vercel Blob storage. Staff can see them from any device.
- **As a claude.ai artifact**, the page uses claude.ai's own storage and never calls `api/pmn.js`.
- **In either place**, staff accounts, customer records, enquiries and ledgers stay in each browser's local storage.

## Setting it up on Vercel

Do these steps once, in the Vercel dashboard for this project:

1. **Storage**: go to **Storage → Create → Blob**, create a store, and connect it to this project. This adds `BLOB_READ_WRITE_TOKEN` by itself.
2. **Office access code**: go to **Settings → Environment Variables** and add `STAFF_KEY`. Pick a long code that only your staff know. Staff type it once per session at the top of the staff page to see submissions and photos and to manage client accounts.
3. **Redeploy** the project so the new settings take effect.

### Optional: automatic reading of bill photos

Without this, clients' bill photos are still attached to their submissions, and clients type the bill details into the table. To have bills read from photos automatically:

- add `ANTHROPIC_API_KEY`, an Anthropic API key (usage is billed to that Anthropic account), and redeploy
- optionally add `ANTHROPIC_MODEL` to choose the model (default `claude-sonnet-5-5`)

Never put any of these keys in `index.html` or anywhere else in the repository.

## Privacy notes

- Each bill photo and record is stored in Vercel Blob under a long random address. Only the server function and signed-in staff are given those addresses, but anyone who has an address can open that file.
- Client passwords are stored only as salted PBKDF2 hashes. Sign-in is checked on the server, and an account locks for a while after 5 failed attempts.

Contact details on the page are samples; replace them with your own.
