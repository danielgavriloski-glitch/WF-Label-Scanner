/** WFAG shared pickup domain logic. No GPS dependency. */
export const PICKUP_STATUSES = ["За подигање", "Подигната", "Не треба да се подига"] as const;
export type PickupStatus = typeof PICKUP_STATUSES[number];
export type Role = "owner" | "colleague" | "accountant";
export type Permission = "pickup:create" | "pickup:read" | "pickup:status" | "pickup:delete" | "hours:read" | "hours:write" | "reports:export" | "reports:send";
const grants: Record<Role, ReadonlySet<Permission>> = {
  owner: new Set(["pickup:create","pickup:read","pickup:status","pickup:delete","hours:read","hours:write","reports:export","reports:send"]),
  colleague: new Set(["pickup:create","pickup:read","pickup:status","pickup:delete"]),
  accountant: new Set(["hours:read","reports:export"])
};
export function can(role: Role, permission: Permission): boolean {
  return grants[role]?.has(permission) ?? false;
}
export interface Pickup {
  id: string;
  location: string;
  description: string;
  status: PickupStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}
export interface PickupAudit {
  pickupId: string;
  actorId: string;
  oldStatus: PickupStatus;
  newStatus: PickupStatus;
  changedAt: string;
}
export function changePickupStatus(
  pickup: Pickup, nextStatus: PickupStatus, actorRole: Role, actorId: string, timestamp: string
): {pickup: Pickup; audit: PickupAudit} {
  if (!can(actorRole, "pickup:status")) throw new Error("Forbidden");
  if (!PICKUP_STATUSES.includes(nextStatus)) throw new Error("Invalid status");
  if (!actorId.trim() || Number.isNaN(Date.parse(timestamp))) throw new Error("Invalid actor or time");
  return {
    pickup: {...pickup, status: nextStatus, updatedAt: timestamp},
    audit: {pickupId: pickup.id, actorId, oldStatus: pickup.status, newStatus: nextStatus, changedAt: timestamp}
  };
}
/** Last calendar day in Europe/Skopje; month/year are local calendar values. */
export function isLastDayOfMonth(year: number, month1to12: number, day: number): boolean {
  return Number.isInteger(year) && Number.isInteger(month1to12) && month1to12 >= 1 && month1to12 <= 12 &&
    day === new Date(Date.UTC(year, month1to12, 0)).getUTCDate();
}
export type ReportDecision = "Испрати" | "Подоцна" | "Откажи";
export function reportAction(decision: ReportDecision): "send" | "remind-in-2-hours" | "cancel-month" {
  if (decision === "Испрати") return "send";
  if (decision === "Подоцна") return "remind-in-2-hours";
  if (decision === "Откажи") return "cancel-month";
  throw new Error("Invalid report decision");
}
