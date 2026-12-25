# Business OS 3.0

Isolated development on business-os-v3 from PR #748 head 63a98e19.
Production is unchanged.

## Verified first checkpoint

Eight local Node tests and strict TypeScript checking passed for the scoped
command transition rules. No mobile or browser runtime has been built yet.

Run:

```sh
node --experimental-strip-types --test v3/universal/src/data/outbox.test.mjs
tsc --strict --noEmit --target es2022 --module esnext v3/universal/src/data/outbox.ts
```

Pending: encrypted persistent storage, authenticated grants, canonical server
receipt adapters, PowerSync evaluation, Expo dependency and lockfile validation,
universal business screens, native services, and full release acceptance.
No production tenant data may be connected to this incomplete foundation.
