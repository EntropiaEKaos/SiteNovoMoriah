export const BED_LEVELS=["BAIXA","MEDIA","ALTA"] as const;
export type PhysicalBed={number:number;level:(typeof BED_LEVELS)[number]};
export function physicalBeds(count:number):PhysicalBed[]{
 return Array.from({length:Math.max(0,Math.floor(count))},(_,i)=>({number:Math.floor(i/3)+1,level:BED_LEVELS[i%3]}));
}
export function bedKey(bed:PhysicalBed){return bed.number+":"+bed.level}
export function parseBedKeys(keys:string[],capacity:number,guests:number):PhysicalBed[]{
 if(!Number.isInteger(guests)||guests<1||keys.length!==guests||new Set(keys).size!==keys.length)throw new Error("Selecione exatamente uma cama por hóspede, sem duplicidades.");
 const allowed=new Map(physicalBeds(capacity).map(b=>[bedKey(b),b]));
 return keys.map(key=>{const bed=allowed.get(key);if(!bed)throw new Error("Leito fora da capacidade cadastrada.");return bed});
}
export function conflictingBeds(requested:PhysicalBed[],occupied:PhysicalBed[]){
 const taken=new Set(occupied.map(bedKey));
 return requested.filter(b=>taken.has(bedKey(b)));
}
