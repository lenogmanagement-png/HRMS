// `users.password_hash` is NOT NULL, so accounts created here get a
// placeholder. Never matches the "scrypt:<salt>:<hash>" format; unused now
// that there is no password login.
export const SSO_ONLY_PASSWORD_HASH = "sso-only";

// Where an account nobody has managed yet starts: able to open HRMS, not to
// change it.
export const NEW_USER_MODULE_ACCESS = ["hrms"];
export const NEW_USER_VIEW_ONLY = ["hrms"];

