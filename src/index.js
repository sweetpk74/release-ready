import Resolver from '@forge/resolver';
import { getReadiness, getIssueContext, getVersions } from './resolvers/index.js';

const resolver = new Resolver();

resolver.define('getReadiness', getReadiness);
resolver.define('getIssueContext', getIssueContext);
resolver.define('getVersions', getVersions);

export const handler = resolver.getDefinitions();
