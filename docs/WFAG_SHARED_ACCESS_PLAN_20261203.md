# WFAG shared pickups and accounting — implementation specification (2026-12-03)

Base branch: fix/wfag-simple-hours-no-gps-20261119. Preserve GPS-free time tracking and existing local records. Do not alter production or migrate/delete records without verified backup.

## Roles and access
- Daniel (owner): full read/write of his work hours, pickups, settings, and exports.
- Colleagues: PWA accessible on Android/iOS; create pickups, view all pickup statuses, change status. No access to hours or accounting. Only owner can delete.
- Accountant: PWA accessible on mobile/desktop; read-only access to Daniel's complete work-hour history, daily/monthly totals and overtime, PDF/Excel exports. No edits or deletes.
- Enforce permissions server-side, not just by hiding controls. Per-user sign-in and audit log.

## Pickups
- Fields: pickup location, item description, optional contact/notes, creator, timestamps.
- Statuses: За подигање / Подигната / Не треба да се подига.
- Record actor and timestamp of every change. Completed/cancelled items move out of active list but remain in history.
- Notify Daniel of new pickup and status changes; keep notification history.

## Accounting reports
- Daily/monthly/date-range PDF and Excel; manual download or send by email.
- Accountant download event creates a notification for Daniel. Separate explicit accountant confirmation 'Извештајот е проверен и во ред'; do not equate download with approval.
- Last calendar day of each month, 12:00 Europe/Skopje: prompt Daniel with 'Испрати', 'Подоцна', 'Откажи'.
- Send ONLY after owner chooses Испрати; Подоцна reminds again after 2 hours; Откажи stops reminders for that month's report; manual sending remains available.
- Keep sent/failure audit history. If report generated at noon, show cutoff clearly and allow later updated report.
- Saved accountant email configurable by owner.

## Platform
- Preserve owner's Android APK and offline time-entry behavior; synchronize when online.
- Installable HTTPS PWA with icon for colleagues/accountant; shared backend, auth, push notifications with permission and fallback in-app history.
- No GPS or location tracking.
- Backups, conflict handling, offline edits, and accurate work-hour calculations are acceptance criteria.

## Next engineering checks
1. Identify Android app modules, storage schema, report generator, and build workflow in this base branch.
2. Implement backend authentication, role authorization, pickup CRUD/status/audit.
3. Build PWA and sync/notifications.
4. Implement reporting, approval prompt, and email service.
5. Test with Android, iPhone, desktop and real offline/online transitions; build APK only after successful tests.
