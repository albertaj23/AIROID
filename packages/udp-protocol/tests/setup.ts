// Property tests run with a fixed seed (override with FUZZ_SEED, like the backend fuzz suites),
// so the 100 % branch-coverage threshold does not depend on which random cases a run happens to
// draw (one branch was reached only by some seeds and failed a gate run).
import * as fc from 'fast-check';

fc.configureGlobal({ seed: Number(process.env.FUZZ_SEED ?? 20261226) });
