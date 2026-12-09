import test from "node:test";
import assert from "node:assert/strict";
import {hasUnitCapacity,maxConcurrentUnits} from "../lib/shared-inventory.ts";
const day=n=>new Date(Date.UTC(2026,11,n));
const stay=(start,end,units=1)=>({start:day(start),end:day(end),units});

test("18 simultaneous individual beds fit; nineteenth is rejected",()=>{
 const reservations=Array.from({length:18},()=>stay(9,12));
 assert.equal(maxConcurrentUnits(reservations,day(9),day(12)),18);
 assert.equal(hasUnitCapacity(18,1,reservations.slice(0,17),day(9),day(12)),true);
 assert.equal(hasUnitCapacity(18,1,reservations,day(9),day(12)),false);
});
test("checkout day can be reused with all other beds occupied",()=>{
 const reservations=[stay(9,10,18)];
 assert.equal(hasUnitCapacity(18,18,reservations,day(10),day(11)),true);
});
test("group reservations and holds consume capacity",()=>{
 const reservations=[stay(9,12,12),stay(10,11,4),stay(10,13,2)];
 assert.equal(hasUnitCapacity(18,1,reservations,day(10),day(11)),false);
 assert.equal(hasUnitCapacity(18,4,reservations,day(11),day(12)),true);
});
test("sequential stays do not artificially sum across the requested window",()=>{
 const reservations=[stay(9,10,15),stay(10,11,15)];
 assert.equal(maxConcurrentUnits(reservations,day(9),day(11)),15);
 assert.equal(hasUnitCapacity(18,3,reservations,day(9),day(11)),true);
});
test("partial overlap consumes capacity on every occupied night",()=>{
 const reservations=[stay(8,10,17),stay(11,14,18)];
 assert.equal(hasUnitCapacity(18,1,reservations,day(9),day(12)),false);
 assert.equal(hasUnitCapacity(18,1,reservations,day(10),day(11)),true);
});
test("a group larger than hostel capacity cannot be accepted",()=>{
 assert.equal(hasUnitCapacity(18,19,[],day(9),day(10)),false);
});
