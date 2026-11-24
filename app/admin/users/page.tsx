// /admin/users — the old address: students (the other kinds have their own pages)
import AdminUsers from '@/components/AdminUsers';

export default function Page() {
  return <AdminUsers fixedTab="student" />;
}
