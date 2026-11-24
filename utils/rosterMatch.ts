// utils/rosterMatch.ts
// Does a student who asks to join match the course's student list (the file the teacher uploaded)?
//   email  must be on the list (that is how the row is found)
//   name   must be the same name: capitals, spaces, dots and the order of the words don't matter
//   ID     when the list has a student ID for them, the ID they typed must be the same (spaces / dashes don't matter)
//   place  the list belongs to ONE term, and lists a section: the student must be joining that term and that section
//          (a list never lets anyone into another course, another section, or a later term of the same course)
// All of it → joined at once. Otherwise the request waits, and the teacher sees what did not match.

const nameKey = (s: string) =>
  s.normalize('NFKC').toLowerCase().replace(/[.,'’\-_()]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' ');
export const sameName = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && nameKey(a) === nameKey(b);
const idKey = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s\-_.]/g, '');
export const sameId = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && idKey(a) === idKey(b);

export type RosterCheck = {
  listed: boolean;                 // the email is on this term's list
  nameOk: boolean; idOk: boolean;  // idOk is true when the list has no ID for them
  sectionOk: boolean;              // joining the section the list puts them in (true when the list has no section)
  listName: string | null; listNo: string | null; listSection: string | null;
  match: boolean;                  // everything matches
};
type Row = { name: string; student_no: string | null; section_id?: string | null; section_name?: string | null };

// row: the list row for this email IN THE TERM being joined (null = not on it). sectionId: the section being joined (null = not chosen).
export function checkRoster(row: Row | null, student: { name: string; studentNo: string | null; sectionId?: string | null }): RosterCheck {
  if (!row) return { listed: false, nameOk: false, idOk: false, sectionOk: false, listName: null, listNo: null, listSection: null, match: false };
  const nameOk = sameName(row.name, student.name);
  const idOk = !row.student_no || sameId(row.student_no, student.studentNo);
  const sectionOk = !row.section_id || !student.sectionId || row.section_id === student.sectionId;
  return { listed: true, nameOk, idOk, sectionOk, listName: row.name, listNo: row.student_no, listSection: row.section_name ?? null,
           match: nameOk && idOk && sectionOk };
}
