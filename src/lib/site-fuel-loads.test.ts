import { describe, expect, it } from "vitest";
import type { SiteFuelLoad } from "@/contracts/operations";
import { dropRepeatedSourceCopies, flagRepeatedAcrossForms, fuelInDateRange, reconcileFuelLoads, reviewedFuelByOperation } from "./site-fuel-loads";
const load=(id:string,changes:Partial<SiteFuelLoad>={}):SiteFuelLoad=>({id,formCode:"FO-26-000001",siteCode:"ST00001",siteName:"Sitio de prueba",project:"NON - MPC",date:"2026-11-01T11:00:00Z",liters:40,fuel:null,levelBefore:"30",levelAfter:"70",hourmeter:"120",origin:"PREVENTIVO",source:"Sytex",link:null,...changes});
describe("fuel events, never site totals",()=>{
  it("keeps all dates at the same site across preventive, corrective and other forms",()=>{
    const rows=reconcileFuelLoads([load("a"),load("b",{formCode:"FO-26-000002",date:"2026-11-03T11:00:00Z",origin:"CORRECTIVO"}),load("c",{formCode:"FO-26-000003",date:"2026-11-02T11:00:00Z",origin:"OTRO"})]);
    expect(rows.map(r=>r.id)).toEqual(["b","c","a"]);
  });
  it("does not discard a second n8n event just because Sytex has the same form",()=>{
    const rows=reconcileFuelLoads([load("a"),load("b",{source:"n8n",date:"2026-11-02T11:00:00Z"})]);
    expect(rows).toHaveLength(2);expect(rows.every(r=>r.possibleDuplicate)).toBe(true);
  });
  it("reconciles only a unique exact cross-source event, keeping the n8n event metadata",()=>{
    expect(reconcileFuelLoads([load("a"),load("b",{source:"n8n"})]).map(r=>r.id)).toEqual(["b"]);
    expect(reconcileFuelLoads([load("a"),load("b",{source:"n8n",date:null})])).toHaveLength(2);
    expect(reconcileFuelLoads([load("a"),load("a2"),load("b",{source:"n8n"})])).toHaveLength(3);
  });
  it("keeps events with different meters or sites even with the same form/time/amount",()=>{
    expect(reconcileFuelLoads([load("a"),load("b",{source:"n8n",hourmeter:"121"}),load("c",{source:"n8n",siteCode:"ST00002"})])).toHaveLength(3);
  });
  it("keeps one copy of a load the old n8n table repeats from Sytex, so it is not downloaded twice",()=>{
    const fromSytex=load("s",{dateBasis:"FORM_START"}),fromN8n=load("n",{source:"n8n",dateBasis:"FORM_START"});
    const rows=dropRepeatedSourceCopies([fromSytex,fromN8n]);
    expect(rows.map(r=>r.id)).toEqual(["s"]);expect(rows[0].possibleDuplicate).toBe(false);
    // ECP insumo copies have no date on either side; two real loads of the same liters stay two.
    const undated={date:null,dateBasis:"UNVERIFIED" as const,hourmeter:null,evidence:"SUPPLY_DECLARATION" as const};
    expect(dropRepeatedSourceCopies([load("s1",undated),load("s2",undated),load("n1",{...undated,source:"n8n",evidence:undefined})]).map(r=>r.id).sort()).toEqual(["s1","s2"]);
  });
  it("never drops the copy that already has a review or a download confirmation",()=>{
    const review={ok:true,changed:false,version:2,sourceHash:"x",updatedAt:null,updatedBy:null};
    expect(dropRepeatedSourceCopies([load("s"),load("n",{source:"n8n",downloadReview:review})]).map(r=>r.id)).toEqual(["n"]);
  });
  it("keeps n8n loads that differ from Sytex in liters, horómetro, site or day",()=>{
    const rows=[load("s"),load("a",{source:"n8n",liters:41}),load("b",{source:"n8n",hourmeter:"121"}),load("c",{source:"n8n",siteCode:"ST00002"}),load("d",{source:"n8n",date:"2026-11-05T11:00:00Z"})];
    expect(dropRepeatedSourceCopies(rows)).toHaveLength(5);
  });
  it("marks the later form that repeats a load of another form (same site, liters and horómetro)",()=>{
    const first=load("a",{formCode:"FO-26-582867",date:"2026-09-16T19:12:00Z",liters:140,hourmeter:"42.3",levelBefore:"-1",levelAfter:"100"});
    const again=load("b",{formCode:"FO-26-615661",date:"2026-09-28T19:26:00Z",liters:140,hourmeter:"42,30",levelBefore:"-1",levelAfter:"100"});
    const rows=flagRepeatedAcrossForms([again,first]);
    expect(rows.find(r=>r.id==="b")?.possibleDuplicate).toBe(true);
    expect(rows.find(r=>r.id==="a")?.possibleDuplicate).toBeFalsy();
  });
  it("does not mark loads without horómetro, with another horómetro, levels or site",()=>{
    const first=load("a",{formCode:"FO-26-000001",hourmeter:"42.3"});
    const rows=flagRepeatedAcrossForms([first,
      load("b",{formCode:"FO-26-000002",hourmeter:null}),load("c",{formCode:"FO-26-000003",hourmeter:"0"}),
      load("d",{formCode:"FO-26-000004",hourmeter:"43"}),load("e",{formCode:"FO-26-000005",hourmeter:"42.3",levelAfter:"90"}),
      load("f",{formCode:"FO-26-000006",hourmeter:"42.3",siteCode:"ST00002"})]);
    expect(rows.filter(r=>r.possibleDuplicate)).toHaveLength(0);
  });
  it("filters instant dates in Argentina and includes undated events when no dates are selected",()=>{
    expect(fuelInDateRange("2026-11-02T01:30:00Z",{from:"2026-11-01",to:"2026-11-01"})).toBe(true);
    expect(fuelInDateRange(null,{from:"",to:""})).toBe(true);
    expect(fuelInDateRange("2026-11-02",{from:"2026-11-01",to:"2026-11-01"})).toBe(false);
  });
  it("sums only OK events by operation, combining task types and reversing a check",()=>{
    const review={ok:true,version:1,sourceHash:"test",updatedAt:null,updatedBy:null};
    const rows=[load("a",{review,liters:10.01}),load("b",{review,project:"NON - MCC",liters:20.125}),load("c",{review,project:"BAS - MPC",liters:50}),load("d",{liters:999})];
    expect(reviewedFuelByOperation(rows)).toEqual([{operation:"BAS",liters:50,count:1,unknownLiters:0},{operation:"NON",liters:30.135,count:2,unknownLiters:0}]);
    expect(reviewedFuelByOperation(rows.map(r=>r.id==="a"?{...r,review:{...review,ok:false}}:r))[1].liters).toBe(20.125);
  });
});
