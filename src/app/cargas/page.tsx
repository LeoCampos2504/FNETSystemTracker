import { redirect } from 'next/navigation';
import { getFuelSessionUser } from '@/server/services/auth-sessions';
import { FuelReports } from '@/components/fuel-reports';
export const dynamic = 'force-dynamic';
export default async function FuelReportsPage() {
  const user = await getFuelSessionUser(); if (!user?.active) redirect('/');
  return <FuelReports userName={user.name} role={user.role} />;
}
