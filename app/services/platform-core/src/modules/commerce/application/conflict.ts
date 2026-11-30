import { apiError } from '../../../shared/errors';
import { CommerceConflict } from '../domain/pack';

/** Runs a domain rule; a refusal leaves as 409 CONFLICT with the rule's message. */
export function asConflict<T>(rule: () => T): T {
  try {
    return rule();
  } catch (e) {
    if (e instanceof CommerceConflict) throw apiError(409, 'CONFLICT', e.message);
    throw e;
  }
}
