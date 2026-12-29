/** Architecture fitness rules (EXECUTION_PLAN §4.1, gate G2). */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'module-internals-private',
      comment: 'A backend module may only import another module through its index.ts',
      severity: 'error',
      from: { path: '^backend/src/modules/([^/]+)/' },
      to: {
        path: '^backend/src/modules/([^/]+)/.+',
        pathNot: ['^backend/src/modules/$1/', '^backend/src/modules/[^/]+/index\\.ts$'],
      },
    },
    {
      name: 'adapters-not-modules',
      comment: 'Device adapters depend only on core ports, never on modules',
      severity: 'error',
      from: { path: '^backend/src/adapters/' },
      to: { path: '^backend/src/(modules|websocket|server|database)/' },
    },
    {
      name: 'core-is-leaf',
      comment: 'Ports in backend/src/core depend on nothing else in the backend',
      severity: 'error',
      from: { path: '^backend/src/core/' },
      to: { path: '^backend/src/(modules|adapters|websocket|server|database|cli)/' },
    },
    {
      name: 'contracts-standalone',
      severity: 'error',
      from: { path: '^contracts/src/' },
      to: { path: '^(backend|web|harness)/' },
    },
    {
      name: 'web-only-contracts',
      comment: 'The web client talks to the server only via the documented API',
      severity: 'error',
      from: { path: '^web/src/' },
      to: { path: '^(backend|harness)/' },
    },
    {
      name: 'no-device-protocols-in-clients',
      severity: 'error',
      from: { path: '^web/src/' },
      to: { path: 'node_modules/(mqtt|noble|@abandonware|serialport|bonjour-service)' },
    },
    {
      name: 'mdns-only-in-network-module',
      severity: 'error',
      from: { path: '^backend/src/', pathNot: '^backend/src/modules/network/' },
      to: { path: 'node_modules/bonjour-service' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.depcruise.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
    },
  },
};
