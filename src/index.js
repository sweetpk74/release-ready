import { makeResolver } from '@forge/resolver';
import { getReadiness, getIssueContext, getVersions } from './resolvers/index.js';

// NOTE: do NOT use `import Resolver from '@forge/resolver'` + `new Resolver()`.
// @forge/resolver is CJS whose class lives only under `.default`; with this
// package set to "type": "module", the default import resolves to the plain
// exports object, so `new Resolver()` throws "X is not a constructor" both
// under Node ESM and in the Forge bundle ("out_namespaceObject is not a
// constructor" on the live site, 28 Nov 2026). makeResolver is a named
// export and does the same define() + getDefinitions() work internally.
export const handler = makeResolver({
  getReadiness,
  getIssueContext,
  getVersions,
});
