# apps/mobile: Fixo (Expo, React Native)

Customer and provider app. Expo SDK 58, Expo Router, TanStack Query, `expo-secure-store`,
`react-native-razorpay`, `expo-notifications`.

**It needs an EAS development build, not Expo Go**, because Razorpay is a native module.

## Run it

```
npm install                                 # from the repo root
cp apps/mobile/.env.example apps/mobile/.env   # then fill in the two values
npx eas-cli login
npx eas-cli init                            # once: creates the EAS project and its id
npx eas-cli build --profile development --platform android
npm run start -w @fixo/mobile               # open the dev build on your phone and connect
```

`EXPO_PUBLIC_API_URL` must be reachable **from the phone** (your computer's LAN address, or the
deployed Render URL), not `localhost`. Put the same URL in `eas.json` for cloud builds.

Push notifications also need the EAS project id (`eas init` writes it to `app.json`).

## How it is organised

```
src/app/            routes (Expo Router)
  (auth)/             login, register
  (customer)/         tabs: services, my bookings, account
  (provider)/         tabs: jobs, my hours, account
  service/[id]        providers for a service
  book/[providerId]   date + time picker, hold, 10-minute countdown, Razorpay checkout
  booking/[id]        detail: cancel with refund, mark complete, review
src/lib/apiClient   fetch wrapper: bearer token, one shared refresh on 401, one retry
src/api/            react-query hooks and the SecureStore token store
src/state/session   who is signed in; the navigator guards routes with Stack.Protected
```

## Checks

```
npm run typecheck -w @fixo/mobile
npm test -w @fixo/mobile              # client, formatting, availability editing
npm run export:check -w @fixo/mobile  # bundles the app with Metro (also runs in CI)
```

## Behaviour worth knowing

- The payment **screen reacts to the checkout result, but only the Razorpay webhook confirms a booking**.
  After checkout the app calls `/payments/verify` (a quick signature check), then polls the booking
  for up to 45 seconds. If the webhook is slow it says so honestly and points to My bookings.
- A booking hold lasts 10 minutes. Leaving the pay screen does **not** release it; it lapses on its
  own, and My bookings shows it with its countdown and a "Release slot" button.
- Times are always shown in Indian time (`Asia/Kolkata`), whatever the phone's zone is.
- Two requests must never refresh the session at once (the API treats a reused refresh token as theft),
  so the client funnels them into one refresh. A test runs the real client against the real API to prove it.
