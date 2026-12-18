import { DailySchedule } from '@/components/daily-schedule';
import Link from 'next/link';
export const dynamic='force-dynamic';
export default function Page(){return <main style={{padding:'clamp(12px,3vw,28px)',background:'var(--paper)',minHeight:'100vh',maxWidth:1280,margin:'0 auto'}}><Link href="/">← Volver a FNET</Link><DailySchedule/></main>;}
