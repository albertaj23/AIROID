import { z } from 'zod';
import { EventId, PageQuery, SessionId, Timestamp, UserId, NetworkId } from './common.js';
import { named } from './registry.js';
import { Access } from './access.js';

export const ClientType = named('ClientType', z.enum(['web', 'android']));
export type ClientType = z.infer<typeof ClientType>;

/** ADR-0008: both roles use every device feature; only an admin manages users. */
export const Role = named('Role', z.enum(['admin', 'member']));
export type Role = z.infer<typeof Role>;

/** Usernames: 1-64 characters, letters, digits and . _ - (trimmed). */
export const Username = named(
  'Username',
  z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9._-]+$/, 'letters, digits, dot, underscore and dash only'),
);
/** A new password (ADR-0003: 10-256 characters). */
export const NewPassword = named('NewPassword', z.string().min(10).max(256));
/** The first-run setup code: 10 Crockford base32 characters, shown as XXXXX-XXXXX (dash optional). */
export const OneTimeCode = named(
  'OneTimeCode',
  z
    .string()
    .trim()
    .regex(/^[0-9A-Za-z]{5}-?[0-9A-Za-z]{5}$/, 'a 10-character code like ABCDE-12345'),
);

/** POST /auth/login (FR-AUTH-01). Web gets an HttpOnly cookie; android gets `token` (ADR-0003). */
export const LoginRequest = named(
  'LoginRequest',
  z.strictObject({
    username: z.string().trim().min(1).max(64),
    password: z.string().min(1).max(256),
    clientType: ClientType,
  }),
);
export type LoginRequest = z.infer<typeof LoginRequest>;

/** ADR-0014. Stored and compared lower-case; the hub lower-cases what it receives. */
export const Email = named('Email', z.email().max(254));
/** `invited` accounts cannot sign in until they join; `disabled` accounts cannot sign in at all. */
export const UserStatus = named('UserStatus', z.enum(['invited', 'active', 'disabled']));
export type UserStatus = z.infer<typeof UserStatus>;
/** `queued`: being sent. `failed`: could not be sent. `manual`: no mail; share the link yourself. */
export const MailDelivery = named('MailDelivery', z.enum(['queued', 'sent', 'failed', 'manual']));
export type MailDelivery = z.infer<typeof MailDelivery>;

/** A pending join or password-reset link. */
export const AccountLink = named(
  'AccountLink',
  z.object({
    expiresAt: Timestamp,
    delivery: MailDelivery,
    /** Only in the response that created it, and only when `delivery` is `manual`. */
    link: z.url().optional(),
  }),
);
export type AccountLink = z.infer<typeof AccountLink>;

export const User = named(
  'User',
  z.object({
    id: UserId,
    username: z.string(),
    role: Role,
    status: UserStatus,
    email: Email.optional(),
    /**
     * An address waiting for its verification link (2.4.0). Sent only to the person themself and
     * to the hub owner.
     */
    pendingEmail: Email.optional(),
    /** For `invited` accounts in the admin routes: the outstanding invitation. */
    invitation: AccountLink.optional(),
    createdAt: Timestamp,
  }),
);
export type User = z.infer<typeof User>;

export const SessionInfo = named(
  'SessionInfo',
  z.object({ id: SessionId, clientType: ClientType, expiresAt: Timestamp }),
);

/** One of the caller's sessions (GET /auth/sessions, ADR-0008). */
export const SessionSummary = named(
  'SessionSummary',
  z.object({
    id: SessionId,
    clientType: ClientType,
    createdAt: Timestamp,
    lastSeenAt: Timestamp,
    expiresAt: Timestamp,
    /** True for the session making this request. */
    current: z.boolean(),
  }),
);
export const SessionList = named('SessionList', z.object({ items: z.array(SessionSummary) }));
export const RevokeOthersResponse = named(
  'RevokeOthersResponse',
  z.object({ revoked: z.number().int().nonnegative() }),
);

export const LoginResponse = named(
  'LoginResponse',
  z.object({
    user: User,
    session: SessionInfo,
    /** Bearer token. Only returned when clientType is "android"; never for "web". */
    token: z.string().min(32).optional(),
  }),
);
export type LoginResponse = z.infer<typeof LoginResponse>;

/** Google sign-in for the signed-in account (ADR-0014). */
export const GoogleAccountStatus = named(
  'GoogleAccountStatus',
  z.object({
    configured: z.boolean(),
    linked: z.boolean(),
    /** The linked Google address (2.1.0). */
    email: z.email().optional(),
    /** Whether the account has a password; linking asks for it (2.1.0). */
    hasPassword: z.boolean().optional(),
  }),
);

/** GET /auth/me */
export const MeResponse = named(
  'MeResponse',
  z.object({
    user: User,
    session: SessionInfo,
    google: GoogleAccountStatus.optional(),
    /** ADR-0015; lets clients hide what the account can't use. Sent by every hub from 1.5.0. */
    access: Access.optional(),
  }),
);
export type MeResponse = z.infer<typeof MeResponse>;

/** What clients need to offer Google sign-in. The client id is public, not a secret. */
export const GoogleConfig = named(
  'GoogleConfig',
  z.object({
    /** The web client id; Android passes it as the server client id. */
    clientId: z.string().min(1),
    /** True when the redirect flow is set up (only usable from http://localhost). */
    web: z.boolean(),
  }),
);
export type GoogleConfig = z.infer<typeof GoogleConfig>;

// ---- first-run setup (ADR-0008) ----
/** GET /auth/setup (public). */
export const SetupStatus = named(
  'SetupStatus',
  z.object({
    /** True while no user exists. */
    needsSetup: z.boolean(),
    /** True when this caller must send the setup code printed in the hub's terminal. */
    codeRequired: z.boolean(),
    /** Present when Google sign-in is configured (ADR-0014). */
    google: GoogleConfig.optional(),
    /** True when POST /auth/signup would take a new account now. Sent by every hub from 2.3.0. */
    signupOpen: z.boolean().optional(),
    /** True when a forgotten password can be reset by mail (2.4.0). */
    recovery: z.boolean().optional(),
    /** True when sign-up asks for an email address (2.4.0). */
    emailRequired: z.boolean().optional(),
    /** True for the online hub (2.4.0). */
    hosted: z.boolean().optional(),
  }),
);
export type SetupStatus = z.infer<typeof SetupStatus>;

/** POST /auth/setup (public): creates the first admin and signs in. */
export const SetupRequest = named(
  'SetupRequest',
  z.strictObject({
    username: Username,
    password: NewPassword,
    clientType: ClientType,
    /** Required unless the request comes from the hub's own Mac. */
    setupCode: OneTimeCode.optional(),
  }),
);
export type SetupRequest = z.infer<typeof SetupRequest>;

/**
 * POST /auth/signup (public, 2.3.0): a new account in no network. `email` (2.4.0) counts only once
 * the person opens the verification link; until then it blocks nobody else from using it.
 */
export const SignupRequest = named(
  'SignupRequest',
  z.strictObject({
    username: Username,
    password: NewPassword,
    clientType: ClientType,
    email: Email.optional(),
  }),
);
export type SignupRequest = z.infer<typeof SignupRequest>;

/** POST /auth/password: change your own password; signs out your other sessions. */
export const ChangePasswordRequest = named(
  'ChangePasswordRequest',
  z.strictObject({ currentPassword: z.string().min(1).max(256), newPassword: NewPassword }),
);

// ---- user management (admin, ADR-0008) ----
export const MailTransport = named('MailTransport', z.enum(['smtp', 'file', 'none', 'brevo']));
export const MailStatus = named('MailStatus', z.object({ transport: MailTransport }));
export const UserList = named(
  'UserList',
  z.object({ items: z.array(User), mail: MailStatus.optional() }),
);
/**
 * Without `password` the account is `invited` and gets a join link at `email`. With `password`
 * it is created `active`.
 */
export const CreateUserRequest = named(
  'CreateUserRequest',
  z
    .strictObject({
      username: Username,
      email: Email.optional(),
      password: NewPassword.optional(),
      role: Role,
      /** The network the person joins. Left out: the only one the caller administers (400 when there are several, no network when there is none). */
      networkId: NetworkId.optional(),
    })
    .refine((v) => v.email !== undefined || v.password !== undefined, {
      message: 'email is required (or password, for an account without an invitation)',
      path: ['email'],
    }),
);
export const UpdateUserRequest = named(
  'UpdateUserRequest',
  z
    .strictObject({ role: Role.optional(), email: Email.optional() })
    .refine((v) => v.role !== undefined || v.email !== undefined, {
      message: 'nothing to change',
    }),
);
export const ResetPasswordRequest = named(
  'ResetPasswordRequest',
  z.strictObject({ newPassword: NewPassword }),
);
export const UserIdParams = z.strictObject({ id: UserId });
export const SessionIdParams = z.strictObject({ id: SessionId });

export const AccountEventsQuery = PageQuery;

export const SESSION_COOKIE = 'nexus_session';

// ---- invitations, password reset (ADR-0014) ----
/** The token from a join or reset link. Sent in request bodies only, so it is never logged. */
export const AccountToken = named(
  'AccountToken',
  z
    .string()
    .min(20)
    .max(128)
    .regex(/^[A-Za-z0-9_-]+$/),
);
export const AccountTokenRequest = named(
  'AccountTokenRequest',
  z.strictObject({ token: AccountToken }),
);
export const AccountTokenInfo = named(
  'AccountTokenInfo',
  z.object({ name: z.string(), email: Email, expiresAt: Timestamp }),
);
export type AccountTokenInfo = z.infer<typeof AccountTokenInfo>;
export const IdToken = named('IdToken', z.string().min(1).max(8192));
/** Join with a password or with a Google identity whose email is the invited one. */
export const CompleteJoinRequest = named(
  'CompleteJoinRequest',
  z.union([
    z.strictObject({ token: AccountToken, password: NewPassword, clientType: ClientType }),
    z.strictObject({
      token: AccountToken,
      google: z.strictObject({ idToken: IdToken }),
      clientType: ClientType,
    }),
  ]),
);
export type CompleteJoinRequest = z.infer<typeof CompleteJoinRequest>;
export const CompletePasswordResetRequest = named(
  'CompletePasswordResetRequest',
  z.strictObject({ token: AccountToken, password: NewPassword }),
);
export type CompletePasswordResetRequest = z.infer<typeof CompletePasswordResetRequest>;

// ---- Google sign-in (ADR-0014) ----
export const GoogleTokenRequest = named(
  'GoogleTokenRequest',
  z.strictObject({
    idToken: IdToken,
    clientType: ClientType,
    /** The nonce from POST /auth/google/nonce that the ID token carries (2.4.0). */
    nonce: z.string().min(16).max(256).optional(),
    /**
     * Sent by clients that can show "Choose your username" (2.4.0). Only then may an unknown
     * account be answered with `{ signup }`; without it the answer stays 403.
     */
    offerSignup: z.literal(true).optional(),
  }),
);
export type GoogleTokenRequest = z.infer<typeof GoogleTokenRequest>;
/** POST /auth/google/nonce (public, 2.4.0): single use, to be put into the next ID token. */
export const GoogleNonce = named(
  'GoogleNonce',
  z.object({ nonce: z.string().min(16).max(256), expiresAt: Timestamp }),
);
export type GoogleNonce = z.infer<typeof GoogleNonce>;

/** A short-lived, sealed proof that Google vouched for this person (2.4.0). */
const SignupTicket = z.string().min(20).max(4096);
export const GoogleSignupOffer = named(
  'GoogleSignupOffer',
  z.object({
    /** For Android. The web's ticket stays in an httpOnly cookie. */
    ticket: SignupTicket.optional(),
    email: Email,
    suggestedUsername: Username,
    expiresAt: Timestamp,
  }),
);
export type GoogleSignupOffer = z.infer<typeof GoogleSignupOffer>;
export const GoogleSignupRequired = named(
  'GoogleSignupRequired',
  z.object({ signup: GoogleSignupOffer }),
);
export type GoogleSignupRequired = z.infer<typeof GoogleSignupRequired>;
/** A session, or (only when `offerSignup` was sent) an offer to create the account. */
export const GoogleSignInResponse = named(
  'GoogleSignInResponse',
  z.union([LoginResponse, GoogleSignupRequired]),
);
export type GoogleSignInResponse = z.infer<typeof GoogleSignInResponse>;
/** POST /auth/google/signup/info (public, 2.4.0). The web sends `{}`: its ticket is a cookie. */
export const GoogleSignupInfoRequest = named(
  'GoogleSignupInfoRequest',
  z.strictObject({ ticket: SignupTicket.optional() }),
);
export type GoogleSignupInfoRequest = z.infer<typeof GoogleSignupInfoRequest>;
/** POST /auth/google/signup (public, 2.4.0): choose a username; a password is optional. */
export const GoogleSignupRequest = named(
  'GoogleSignupRequest',
  z.strictObject({
    ticket: SignupTicket.optional(),
    username: Username,
    password: NewPassword.optional(),
    clientType: ClientType,
  }),
);
export type GoogleSignupRequest = z.infer<typeof GoogleSignupRequest>;

// ---- forgotten password, own email, deleting the account (2.4.0) ----
/** An empty answer that says nothing about whether an account or address exists. */
export const AcceptedResponse = named('AcceptedResponse', z.object({}));
export type AcceptedResponse = z.infer<typeof AcceptedResponse>;
/** POST /auth/forgot (public): a username or an email address. */
export const ForgotPasswordRequest = named(
  'ForgotPasswordRequest',
  z.strictObject({ identifier: z.string().trim().min(1).max(254) }),
);
export type ForgotPasswordRequest = z.infer<typeof ForgotPasswordRequest>;
/** POST /auth/email: add or change your own address. It counts once verified. */
export const SetEmailRequest = named(
  'SetEmailRequest',
  z.strictObject({ email: Email, currentPassword: z.string().min(1).max(256).optional() }),
);
export type SetEmailRequest = z.infer<typeof SetEmailRequest>;
/** DELETE /auth/me: the password, or a fresh Google ID token for an account without one. */
export const DeleteAccountRequest = named(
  'DeleteAccountRequest',
  z.strictObject({
    currentPassword: z.string().min(1).max(256).optional(),
    idToken: IdToken.optional(),
  }),
);
export type DeleteAccountRequest = z.infer<typeof DeleteAccountRequest>;

/**
 * Android sends `idToken`; the web sends no token and then navigates to `authorizationUrl`.
 * `currentPassword` is required from 2.1.0 when the account has a password, so a stolen session
 * alone cannot link a Google account (threat model R-1).
 */
export const LinkGoogleRequest = named(
  'LinkGoogleRequest',
  z.strictObject({
    idToken: IdToken.optional(),
    currentPassword: z.string().min(1).max(256).optional(),
  }),
);
export type LinkGoogleRequest = z.infer<typeof LinkGoogleRequest>;
export const LinkGoogleResponse = named(
  'LinkGoogleResponse',
  z.object({ linked: z.boolean(), authorizationUrl: z.url().optional() }),
);
export type LinkGoogleResponse = z.infer<typeof LinkGoogleResponse>;
/** `join`: finish this invitation with the Google account. */
export const GoogleStartQuery = z.strictObject({ join: AccountToken.optional() });
/** Google adds parameters of its own, so unknown keys are ignored here. */
export const GoogleCallbackQuery = z.object({
  code: z.string().max(2048).optional(),
  state: z.string().max(512).optional(),
  error: z.string().max(200).optional(),
});

// ---- account events (admin, ADR-0014) ----
export const AccountEventType = named(
  'AccountEventType',
  z.enum([
    'account.created',
    'account.invited',
    'account.joined',
    'account.disabled',
    'account.enabled',
    'account.deleted',
    'account.role_changed',
    'account.email_changed',
    'invitation.resent',
    'invitation.revoked',
    'mail.failed',
    'password.reset_requested',
    'password.reset',
    'password.changed',
    'google.linked',
    'google.unlinked',
    'account.email_verified',
    'network.activity_access_changed',
  ]),
);
export type AccountEventType = z.infer<typeof AccountEventType>;
export const AccountEvent = named(
  'AccountEvent',
  z.object({
    id: EventId,
    type: AccountEventType,
    userId: UserId,
    username: z.string(),
    /** Who did it, when it was not the account itself. */
    actorId: UserId.optional(),
    timestamp: Timestamp,
  }),
);
export type AccountEvent = z.infer<typeof AccountEvent>;
export const AccountEventPage = named(
  'AccountEventPage',
  z.object({ items: z.array(AccountEvent), nextCursor: z.string().optional() }),
);
export type AccountEventPage = z.infer<typeof AccountEventPage>;

export type GoogleAccountStatus = z.infer<typeof GoogleAccountStatus>;
export type MailStatus = z.infer<typeof MailStatus>;
export type AccountTokenRequest = z.infer<typeof AccountTokenRequest>;
export type SessionSummary = z.infer<typeof SessionSummary>;
export type SessionList = z.infer<typeof SessionList>;
export type RevokeOthersResponse = z.infer<typeof RevokeOthersResponse>;
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequest>;
export type UserList = z.infer<typeof UserList>;
export type CreateUserRequest = z.infer<typeof CreateUserRequest>;
export type UpdateUserRequest = z.infer<typeof UpdateUserRequest>;
export type ResetPasswordRequest = z.infer<typeof ResetPasswordRequest>;
