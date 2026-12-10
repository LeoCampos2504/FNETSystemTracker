import {beforeEach,describe,expect,it,vi} from 'vitest';
import type {OperationsActor} from './operations';
const m=vi.hoisted(()=>({directory:vi.fn(),transaction:vi.fn(),query:vi.fn()}));
vi.mock('./operations',()=>({fail:(code:string,status:number)=>{throw Object.assign(Error(code),{code,status});}}));
vi.mock('./guard-days',()=>({guardDirectory:m.directory}));
vi.mock('@/server/prisma',()=>({getPrismaClient:()=>({$queryRawUnsafe:m.query,$transaction:m.transaction})}));
import {addGuardCrew,guardCrewAccess,crewOverview} from './guard-crews';
const actor={user:{id:'00000000-0000-4000-8000-000000000001',role:'COORDINATOR'},allowed:['NOA - MPC Mantenimiento']} as OperationsActor;
beforeEach(()=>{vi.clearAllMocks();m.directory.mockResolvedValue({zones:['BAS','NOA'],technicians:['Técnico A','Técnico B']});m.query.mockResolvedValue([{ready:false}]);m.transaction.mockImplementation(async run=>run({$queryRawUnsafe:m.query}));});
describe('guard crew server access and transaction wiring',()=>{
  it('gives every coordinator all zones and the real technician names, whatever projects the account is limited to',async()=>{expect(await guardCrewAccess(actor)).toMatchObject({admin:false,zones:['BAS','NOA'],technicians:['Técnico A','Técnico B']});expect(await guardCrewAccess({...actor,allowed:null})).toMatchObject({zones:['BAS','NOA']});});
  it('gives CTIC no directory/write access and reports missing storage explicitly',async()=>{const data=await crewOverview({...actor,ctic:true},'2026-10-01','2026-10-31');expect(data).toMatchObject({canManageCrews:false,crewStorageReady:false,crews:[],zones:[]});expect(m.directory).not.toHaveBeenCalled();});
  it('checks storage inside a Prisma transaction, does not fall back to client-only persistence',async()=>{await expect(addGuardCrew(actor,{requestKey:crypto.randomUUID(),zone:'NOA',technicians:['Técnico A','Técnico B'],startAt:'2026-10-14T08:00',endAt:'2026-10-21T08:00',legacyIds:[]})).rejects.toMatchObject({code:'GUARD_STORAGE_PENDING'});expect(m.transaction).toHaveBeenCalledTimes(1);expect(m.query.mock.calls.some(([sql])=>String(sql).includes('INSERT'))).toBe(false);});
});
