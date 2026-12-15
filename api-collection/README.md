# Fixo API collection (Bruno)

1. Install [Bruno](https://www.usebruno.com/) and open this folder as a collection.
2. Pick the **local** environment (`baseUrl` = `http://localhost:3000`).
3. Start the API (`npm run dev:api`) with a seeded database (`npm run db:seed -w @fixo/api`).
4. Run the requests in order (or use Run Collection). Each one saves what the next needs
   (`accessToken`, `refreshToken`, `serviceId`, `providerId`, `date`).

Seeded logins: `asha@fixo.test` and `vikram@fixo.test` (customers); providers use their first name,
for example `ravi@fixo.test`. Password `Password123!`.
