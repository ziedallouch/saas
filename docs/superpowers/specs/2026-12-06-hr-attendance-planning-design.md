# HR attendance and planning — design (agreed with the owner 2026-12-06)

Two concepts, kept apart:

| | Planning (timesheet) | Presence (attendance) |
|---|---|---|
| Meaning | hours an employee is *expected* to work | hours they *actually* worked |
| Written by | planners; confirmed per week by the department manager | the employee (clock in/out); corrected by a manager |
| Stored as | local wall time + timezone | absolute instants (`timestamptz`) |

Overtime, lateness and absence are never stored: computed on read from presence vs planning vs approved
leave vs holidays, so a correction fixes every report at once.

## Features and permissions

| Feature | Requires | Permissions |
|---|---|---|
| `hr.attendance` | `hr.employee` | `.read`, `.write` (punch myself), `.manage` (correct others, never self) |
| `hr.planning` | `hr.employee` | `.read`, `.write` (draft), `.approve` (confirm a week) |

The comparison report needs both features. HR Manager gets everything; HR Employee gets read + own punches.

## Timezones — safe under any zone change

1. A punch is an instant (`timestamptz`); zone or DST changes cannot move it. Worked time = out − in as
   instants (23 h / 25 h DST days count right).
2. An employee has an IANA timezone; NULL falls back to the tenant default in `hr.settings`.
3. Each punch snapshots `timezone` and `work_date` (local date at clock-in). Moving the employee or changing
   the default never rewrites history; a 22:00–06:00 shift stays on its start day.
4. Planning is local wall time + zone ("08:00 Tunis" stays 08:00 across DST); converted to instants with the
   planned day's zone only when compared.
5. The server decides the work day; the browser only displays.

## Presence (step 1)

- Clock in / clock out with server time. At most one open entry per employee.
- Corrections (add, edit, delete) by the employee's direct manager, or a holder of `hr.attendance.manage` whose
  scope covers the employee; never one's own entries. Every entry records who created / last changed it.
- IP on every punch, set by the gateway inside the signed context (never from client headers).
- Browser geolocation (lat, lng, accuracy) when given. Per-tenant setting `require_location`: when on, a punch
  without a location is refused (a manager can still enter the time).
- Location and IP are read only by those who may manage the entry (personal data).

## Planning (step 2)

- Weekly pattern: reusable templates (per weekday, one or more local time ranges) assigned to an employee from
  a start date. Day overrides on specific dates (other hours, or not working).
- `hr.department.manager_id` (new, nullable, set on the Departments page).
- Confirmation unit: one ISO week (Mon–Sun) of one department. A department manager confirms and overrides for
  their department **and its whole subtree**. Each department's week is confirmed separately.
- A confirmed week is locked: changes refused, except overrides by the department manager (logged); anyone
  else needs the week reopened first (reopen logged).
- A manager's own planning is confirmed / overridden by the parent department's manager or an
  `hr.planning.approve` holder, never by themselves.

## Report (step 3)

- Tenant holiday list (date, name), entered by HR.
- Per employee and day: planned vs worked minutes, lateness (with grace), overtime per day and per week,
  absence = planned day with no punch, no approved leave, not a holiday. No pay rates (payroll is deferred).

Agreed 2026-12-06 (step 3):

- Holidays live in `hr.holiday` (one per date), feature `hr.planning`: read with `hr.planning.read`, written
  with tenant scope on `hr.planning.write` (like patterns). New leave requests skip them when counting days;
  existing requests keep their stored count.
- A holiday or an approved leave day plans 0 minutes; any work on it is overtime.
- Overtime: per day, worked − planned when positive; per ISO week, worked − planned of the week when positive.
- Lateness: tenant setting `late_grace_minutes` (default 5). Late = first clock-in later than planned start +
  grace, counted in full; leaving early = last clock-out earlier than planned end − grace. Punches compare in
  the entry's own zone. An open entry counts nothing yet.
- Status of a day: holiday, leave, present (punched), absent (planned, past, nothing else), upcoming, off.
- Report `GET /hr/report` needs both features. Rows: employees whose planning *and* attendance the caller
  reads, or whom the caller heads as department manager. Screen: department + week or month, one totals row
  per employee, click for the day-by-day detail.
