import test from "node:test";
import assert from "node:assert/strict";
import {PrismaClient} from "@prisma/client";
import {hasUnitCapacity} from "../lib/shared-inventory.ts";
import {parseBedKeys} from "../lib/hostel-beds.ts";

const url=new URL(process.env.DATABASE_URL||"postgresql://invalid@localhost/invalid");
if(!["127.0.0.1","localhost"].includes(url.hostname)||url.pathname!=="/moriah_hostel_ci")throw new Error("Integration tests require an isolated localhost database named moriah_hostel_ci.");
const db=new PrismaClient();
const day=n=>new Date(Date.UTC(2030,0,n,12));
const active=["NEW","CONFIRMED","CHECKED_IN"];
const reserve=(roomId,keys,start=day(10),end=day(12))=>db.$transaction(async tx=>{
 await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${roomId}))`;
 const beds=parseBedKeys(keys,18,keys.length);
 const others=await tx.bookingLead.findMany({where:{accommodationId:roomId,status:{in:["CONFIRMED","CHECKED_IN"]},checkIn:{lt:end},checkOut:{gt:start}},select:{checkIn:true,checkOut:true,guests:true}});
 if(!hasUnitCapacity(18,beds.length,others.map(b=>({start:b.checkIn,end:b.checkOut,units:b.guests})),start,end))throw new Error("CAPACITY");
 for(const bed of beds){
   const conflict=await tx.bookingLead.findFirst({where:{accommodationId:roomId,status:{in:active},checkIn:{lt:end},checkOut:{gt:start},OR:[{bedNumber:bed.number,bedLevel:bed.level},{bedAssignments:{some:{bedNumber:bed.number,bedLevel:bed.level}}}]}});
   if(conflict)throw new Error("BED_CONFLICT");
 }
 return tx.bookingLead.create({data:{accommodationId:roomId,name:"CI guest",phone:"000",guests:beds.length,status:"CONFIRMED",checkIn:start,checkOut:end,bedNumber:beds.length===1?beds[0].number:null,bedLevel:beds.length===1?beds[0].level:null,...(beds.length>1?{bedAssignments:{create:beds.map(b=>({bedNumber:b.number,bedLevel:b.level}))}}:{})}});
},{timeout:15000});

test("isolated PostgreSQL: shared inventory lock serializes concurrent bed allocations",async()=>{
 const room=await db.accommodation.create({data:{name:"CI hostel",description:"Isolated fixture",type:"HOSTEL",sharedRoom:true,capacity:18,bedCount:18}});
 try{
   const results=await Promise.allSettled([reserve(room.id,["1:BAIXA"]),reserve(room.id,["1:BAIXA"])]);
   assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
   const rejected=results.find(r=>r.status==="rejected");
   assert.match(String(rejected.reason),/BED_CONFLICT/);
   const group=await reserve(room.id,["1:MEDIA","1:ALTA","2:BAIXA"]);
   assert.equal(await db.bookingBedAssignment.count({where:{bookingId:group.id}}),3);
   await assert.rejects(reserve(room.id,["2:BAIXA"]),/BED_CONFLICT/);
   await assert.rejects(reserve(room.id,["2:MEDIA","1:ALTA"]),/BED_CONFLICT/);
   assert.equal(await db.bookingLead.count({where:{accommodationId:room.id}}),2);
   const levels=["BAIXA","MEDIA","ALTA"];
   const remaining=Array.from({length:18},(_,i)=>(Math.floor(i/3)+1)+":"+levels[i%3]).slice(4);
   await reserve(room.id,remaining);
   await assert.rejects(reserve(room.id,["6:ALTA"]),/CAPACITY/);
   const next=await reserve(room.id,["1:BAIXA"],day(12),day(13));
   assert.ok(next.id);
   await db.bookingLead.update({where:{id:group.id},data:{status:"CHECKED_OUT"}});
   await reserve(room.id,["1:MEDIA","1:ALTA"]);
   await assert.rejects(reserve(room.id,["1:BAIXA"]),/BED_CONFLICT/);
 }finally{
   await db.bookingLead.deleteMany({where:{accommodationId:room.id}});
   await db.accommodation.delete({where:{id:room.id}});
 }
});
test.after(()=>db.$disconnect());
