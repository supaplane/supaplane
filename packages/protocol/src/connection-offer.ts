import { z } from "zod";

export const PairingInvitationSchema = z.object({
  id: z.string().min(1),
  expiresAt: z.number().int().nonnegative(),
});

export type PairingInvitation = z.infer<typeof PairingInvitationSchema>;

/**
 * V2 offer for planned relay pairing. The URL fragment carries base64url-encoded
 * JSON. Parsing validates the offer without connecting to the relay or verifying
 * the daemon's identity.
 *
 * Older offers can omit the invitation. For new pairings, use
 * `acceptNewPairingOffer` to check expiry and `redeemPairingInvitation` to
 * check the id against the caller's record of redeemed invitations.
 */
export const ConnectionOfferV2Schema = z.object({
  v: z.literal(2),
  serverId: z.string().min(1),
  daemonPublicKeyB64: z.string().min(1),
  relay: z.object({
    endpoint: z.string().min(1),
    useTls: z.boolean().optional(),
  }),
  daemon: z
    .object({
      label: z.string().optional(),
      version: z.string().optional(),
    })
    .optional(),
  issuedAt: z.number().int().nonnegative().optional(),
  invitation: PairingInvitationSchema.optional(),
});

export type ConnectionOfferV2 = z.infer<typeof ConnectionOfferV2Schema>;
export type ConnectionOffer = ConnectionOfferV2;
export type NewPairingOffer = ConnectionOfferV2 & { invitation: PairingInvitation };

export type NewPairingRejection = "missing_invitation" | "expired_invitation";

export type NewPairingResult =
  | { ok: true; offer: NewPairingOffer }
  | { ok: false; reason: NewPairingRejection };

export type InvitationRedemptionRejection = NewPairingRejection | "reused_invitation";

export type InvitationRedemptionResult =
  | { ok: true; offer: NewPairingOffer; invitationId: string }
  | { ok: false; reason: InvitationRedemptionRejection };

/**
 * Decide whether an already parsed offer can start a new pairing.
 *
 * A missing invitation is rejected. Treat an invitation as expired when
 * `nowMs` is non-finite or at least `expiresAt`. Whether that invitation id was already
 * redeemed is `redeemPairingInvitation`.
 */
export function acceptNewPairingOffer(offer: ConnectionOfferV2, nowMs: number): NewPairingResult {
  const invitation = offer.invitation;
  if (invitation === undefined) {
    return { ok: false, reason: "missing_invitation" };
  }
  if (!Number.isFinite(nowMs) || invitation.expiresAt <= nowMs) {
    return { ok: false, reason: "expired_invitation" };
  }
  return { ok: true, offer: { ...offer, invitation } };
}

/**
 * Decide whether a new pairing can redeem this invitation once.
 *
 * Missing and expired invitations keep the `acceptNewPairingOffer` result,
 * including when an expired id is already in `redeemedIds`. A live id already
 * in that set is `reused_invitation`. Success returns `invitationId` for the
 * caller to record. This function does not mutate `redeemedIds`.
 */
export function redeemPairingInvitation(
  offer: ConnectionOfferV2,
  nowMs: number,
  redeemedIds: ReadonlySet<string>,
): InvitationRedemptionResult {
  const accepted = acceptNewPairingOffer(offer, nowMs);
  if (!accepted.ok) {
    return accepted;
  }
  const invitationId = accepted.offer.invitation.id;
  if (redeemedIds.has(invitationId)) {
    return { ok: false, reason: "reused_invitation" };
  }
  return { ok: true, offer: accepted.offer, invitationId };
}

const BASE64_GROUP_SIZE = 4;
const OFFER_FRAGMENT_PREFIX = "#offer=";

function decodeBase64UrlToUtf8(input: string): string {
  const base64 = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(
    base64.length + ((BASE64_GROUP_SIZE - (base64.length % BASE64_GROUP_SIZE)) % BASE64_GROUP_SIZE),
    "=",
  );
  const binary = globalThis.atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function encodeBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return globalThis.btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function decodeOfferFragmentPayload(encoded: string): unknown {
  const json = decodeBase64UrlToUtf8(encoded);
  return JSON.parse(json) as unknown;
}

function extractOfferFragmentEncoded(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const fragmentIndex = trimmed.indexOf("#");
  if (fragmentIndex === -1 || !trimmed.startsWith(OFFER_FRAGMENT_PREFIX, fragmentIndex)) {
    return null;
  }
  const encoded = trimmed.slice(fragmentIndex + OFFER_FRAGMENT_PREFIX.length).trim();
  return encoded.length > 0 ? encoded : null;
}

/**
 * Parse a pairing-offer URL of the form `https://app.supaplane.com/#offer=<base64url>`.
 *
 * Returns `null` if the input has no `#offer=` fragment. Throws if the fragment
 * exists but the payload is malformed or fails schema validation.
 */
export function parseConnectionOfferFromUrl(input: string): ConnectionOfferV2 | null {
  const encoded = extractOfferFragmentEncoded(input);
  if (!encoded) return null;
  const payload = decodeOfferFragmentPayload(encoded);
  return ConnectionOfferV2Schema.parse(payload);
}

export interface BuildOfferUrlArgs {
  offer: ConnectionOfferV2;
  appBaseUrl: string;
}

export function encodeOfferToFragmentUrl(args: BuildOfferUrlArgs): string {
  const json = JSON.stringify(args.offer);
  const encoded = encodeBase64Url(json);
  return `${args.appBaseUrl.replace(/\/$/, "")}/${OFFER_FRAGMENT_PREFIX}${encoded}`;
}
