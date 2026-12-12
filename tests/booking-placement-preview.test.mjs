import test from "node:test";
import assert from "node:assert/strict";
import {proposeSuitePlacements} from "../lib/booking-placement-preview.ts";
const room=(id,capacity=5)=>({id,name:id,capacity});
const stay=(id,arrival,departure,options,guests=4)=>({id,arrival,departure,options,guests});
test("overlapping Booking references never receive the same suite",()=>{
 const rows=[stay("A","2026-12-28","2027-01-03",[room("Aviação")]),stay("B","2026-12-29","2027-01-03",[room("Aviação")])];
 assert.equal(proposeSuitePlacements(rows).length,1);
});
test("checkout allows the same suite on the next arrival",()=>{
 const rows=[stay("A","2026-12-24","2026-12-26",[room("Aviação")]),stay("B","2026-12-26","2027-01-01",[room("Aviação")])];
 assert.equal(proposeSuitePlacements(rows).length,2);
});
test("capacity, invalid intervals and repeated identifiers are checked",()=>{
 const rows=[stay("A","2026-12-24","2026-12-26",[room("small",2)]),stay("B","2026-12-24","2026-12-26",[room("big",8)]),stay("B","2026-12-28","2026-12-29",[room("big",8)]),stay("C","2026-02-30","2026-03-04",[room("big",8)])];
 assert.deepEqual(proposeSuitePlacements(rows).map(x=>x.bookingId),["B"]);
});
test("a constrained guest is considered before a flexible guest",()=>{
 const rows=[stay("flex","2026-12-24","2027-01-01",[room("A"),room("B")]),stay("only","2026-12-30","2027-01-02",[room("A")])];
 const result=proposeSuitePlacements(rows);
 assert.equal(result.length,2);
 assert.equal(result.find(x=>x.bookingId==="only").roomId,"A");
 assert.equal(result.find(x=>x.bookingId==="flex").roomId,"B");
});
