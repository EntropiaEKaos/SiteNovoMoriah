import test from "node:test";
import assert from "node:assert/strict";
import {physicalBeds,parseBedKeys,conflictingBeds} from "../lib/hostel-beds.ts";
test("six triple bunks expose exactly 18 physical beds",()=>{const beds=physicalBeds(18);assert.equal(beds.length,18);assert.deepEqual(beds.at(-1),{number:6,level:"ALTA"});});
test("group selects exactly one physical bed per guest",()=>assert.equal(parseBedKeys(["1:BAIXA","1:MEDIA","2:ALTA"],18,3).length,3));
test("duplicate bed cannot be assigned to a group",()=>assert.throws(()=>parseBedKeys(["1:BAIXA","1:BAIXA"],18,2)));
test("incomplete selection fails",()=>assert.throws(()=>parseBedKeys(["1:BAIXA"],18,2)));
test("out of range and nonexistent heights fail",()=>{assert.throws(()=>parseBedKeys(["7:BAIXA"],18,1));assert.throws(()=>parseBedKeys(["1:INVALIDA"],18,1));assert.throws(()=>parseBedKeys(["2:ALTA"],4,1));});
test("conflicts detected across all requested beds",()=>assert.deepEqual(conflictingBeds(parseBedKeys(["1:BAIXA","2:ALTA"],18,2),parseBedKeys(["2:ALTA"],18,1)),[{number:2,level:"ALTA"}]));
