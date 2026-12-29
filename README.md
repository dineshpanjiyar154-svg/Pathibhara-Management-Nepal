# Pathibhara Management Nepal

Website for an accounting, tax and digital marketing firm in Nepal. It is a single self-contained page: `index.html`.

## What's in it

- Home, services, digital marketing (services and packages), About us and Contact us sections
- Nepal personal income tax calculator, docked at the bottom of the screen
- VAT bill portal: clients sign in, enter sales and purchase bills, and attach bill photos that Claude reads into the bill table
- Staff dashboard: customer records, website enquiries, client and staff registration, compliance checklist, VAT clients with Excel export, income and expense ledgers, and a profit and loss report

## Running it

Open `index.html` in a browser. Records, enquiries and ledgers are kept in the browser's local storage.

Some features use the claude.ai artifact runtime (`window.claude`): bill submissions, shared client accounts, bill photo reading and Excel downloads. They only work when the page is opened as a claude.ai artifact. Anywhere else the page shows a message saying so, and the rest of the site still works.

Contact details on the page are samples; replace them with your own.
