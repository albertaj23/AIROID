import { createMemoryRepositories } from '../../src/core/memory/index.js';
import { runRepositoryContract } from './repositories.contract.js';

runRepositoryContract('memory', () => ({ repos: createMemoryRepositories() }));
