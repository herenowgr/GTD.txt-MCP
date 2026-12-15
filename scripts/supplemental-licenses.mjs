import { fileURLToPath } from 'node:url';

// The npm archive omits this notice. Keep the upstream license for the exact locked version.
export const supplementalLicenses = new Map([
  ['node_modules/saxes@5.0.1', fileURLToPath(new URL('../vendor/licenses/saxes-5.0.1/LICENSE', import.meta.url))],
]);
