# ADR-0019 — Verified email, recovery and sign-up with Google

**Status:** Accepted (owner approved Wave 8 phase 1). **Supersedes in part:** ADR-0014 ("No sign-up via Google") and ADR-0016 (sign-up takes no email address). Plan: `docs/plans/WAVE8_PLAN.md` §5. Contract 2.4.0; not yet built: cards BE-017, BE-018 and WEB-011.

## Context

On the internet, people must be able to get back in without the hub's owner, and expect to sign up with Google. An unchecked address must neither receive a reset nor block its real owner.

## Decision

- **D4. Sign-up with Google.** Google proves the email; the person picks a username and, optionally, a password, and can then sign in either way. A new account gets a 10-minute sealed ticket (web: `httpOnly` cookie; Android: in the response). Only a client that sends `offerSignup` gets the offer; others keep the 403. Android sends a nonce issued by the hub.
- **D5. Never link silently.** If the email already has an account, the person signs in and then links.
- **D6. An email counts once verified.** It waits in `users.pending_email` (not unique) and moves to `users.email` when the link is opened. Resets go only there. Addresses already stored count as verified.
- **Say nothing.** Sign-up and "forgot password" answer the same, equally fast, whether an account or address exists.
- **Reset links** last 1 hour, work once, replace older ones, sign out every device and send a notice.
- **Passwords:** at least 10 characters and not common, not containing the username, email name or "airoid", not one run. One function, everywhere a password is set.
- **Delete my account** asks for the password or Google again; refused for a network's last admin. `/privacy` says what is stored.
- Sign-up by Google obeys `NEXUS_SIGNUP`, the account cap and the clean-up of unused accounts.
- D11: Wave 7 rules stay. A new account reaches nothing. Online, creating or joining a network needs a verified email or Google.

## Consequences

- Recovery needs a mail sender. A hub without one says so instead of pretending; an account without a verified address asks the hub owner.
- The hub owner can still reset anyone's password (the honest limit of ADR-0016).
- Older clients are unaffected: every addition is optional.
