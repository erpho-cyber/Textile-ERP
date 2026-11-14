/**
 * Employees of one department, for a picker that belongs to that department -
 * a cutting hand-over lists the Cutting staff, a QC check the QC staff.
 *
 * Matched on the Employee master's Department, ignoring case. With no
 * department, or nobody yet filed under it, the whole list comes back, so a
 * picker is never left empty by a master that has not been sorted out.
 */
export function inDepartment(employees, department) {
  const list = employees ?? [];
  if (!department) return list;
  const want = department.trim().toLowerCase();
  const matched = list.filter((e) => (e.department ?? '').trim().toLowerCase() === want);
  return matched.length ? matched : list;
}
