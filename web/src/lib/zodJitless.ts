// Imported first in main.tsx, before anything that loads zod (UI2-09 finding).
//
// Zod 4 decides per schema, when the schema is *created*, whether to compile a fast parser, and
// probes `Function('')` to find out if eval is allowed. The hub's CSP (`script-src 'self'`, no
// 'unsafe-eval') blocks that probe and reports a violation on every page. The contracts package
// creates all its schemas at import time, so `z.config({ jitless: true })` called afterwards is too
// late (tried and verified: the violations remain). zod keeps its global config on
// `globalThis.__zod_globalConfig`, the same object `z.config` writes to; setting `jitless` there
// before zod loads is the only ordering that works from the web side. Covered by the zero-CSP
// assertion in harness/e2e/web/qa-ui002.spec.ts: if a zod upgrade moves this, that test fails.
const g = globalThis as { __zod_globalConfig?: { jitless?: boolean } };
g.__zod_globalConfig ??= {};
g.__zod_globalConfig.jitless = true;
