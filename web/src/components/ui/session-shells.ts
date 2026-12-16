/** The shells a session may run its commands in, as Meka names them, in the order its `/shell` picker draws them. */
export const SESSION_SHELLS = ['host', 'managed', 'wsl'] as const;

export type SessionShell = (typeof SESSION_SHELLS)[number];
