import crypto from "crypto";

/**
 * Hashes an invitation token with SHA-256 so raw tokens are never stored in the database.
 */
export function hashInviteToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}
