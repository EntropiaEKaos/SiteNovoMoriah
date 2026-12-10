import "server-only";
import {readFileSync} from "node:fs";
type RecordValue=Record<string,unknown>;
const obj=(v:unknown):RecordValue=>v&&typeof v==="object"&&!Array.isArray(v)?v as RecordValue:{};
const str=(v:unknown)=>typeof v==="string"?v.trim():"";
const id=(v:unknown)=>/^\d{1,16}$/.test(String(v??""))?String(v):"";
const list=(v:unknown)=>Array.isArray(v)?v.map(obj):[];
function readToken(){if(process.env.MORIAH_PRIVATE_HOMOLOGATION!=="1")return "";try{return readFileSync("/run/moriah-beds24/read-token","utf8").trim();}catch{return "";}}
export const beds24Configured=()=>Boolean(readToken());
export class Beds24Error extends Error{}
async function read(endpoint:"properties"|"bookings",params:URLSearchParams){
  const token=readToken();
  if(!token)throw new Beds24Error("Credencial de leitura não configurada na AWS.");
  const url=new URL("https://beds24.com/api/v2/"+endpoint);url.search=params.toString();
  const rows:RecordValue[]=[];
  for(let page=1;page<=5;page++){
    let response:Response;
    try{response=await fetch(url,{method:"GET",headers:{accept:"application/json",token},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(12000)});}
    catch{throw new Beds24Error("Falha de comunicação com Beds24.");}
    if(!response.ok)throw new Beds24Error(response.status===401||response.status===403?"Credencial inválida ou permissão insuficiente.":response.status===429?"Limite temporário da API. Aguarde antes de consultar novamente.":"Beds24 retornou HTTP "+response.status+".");
    let raw:RecordValue;
    try{raw=obj(await response.json());}catch{throw new Beds24Error("Resposta inválida da API.");}
    if(raw.success===false||!Array.isArray(raw.data))throw new Beds24Error("Formato inesperado da API Beds24.");
    rows.push(...list(raw.data));
    const pages=obj(raw.pages);
    if(!pages.nextPageExists&&!pages.nextPageLink)return rows;
    if(page===5)throw new Beds24Error("Consulta excedeu cinco páginas. Reduza o período.");
    const next=str(pages.nextPageLink);
    if(!next)throw new Beds24Error("Paginação incompleta. Reduza o período.");
    const parsed=new URL(next,url);
    if(parsed.origin!==url.origin||parsed.pathname!==url.pathname||parsed.username||parsed.password)throw new Beds24Error("Paginação inesperada.");
    url.search=parsed.search;
  }
  return rows;
}
export async function beds24Rooms(){
  const rows=await read("properties",new URLSearchParams({includeAllRooms:"true"}));
  return rows.flatMap(p=>list(p.roomTypes).map(r=>({propertyId:id(p.id),propertyName:str(p.name),roomId:id(r.id),name:str(r.name)}))).filter(r=>r.propertyId&&r.roomId&&r.name);
}
export function validBedsDate(value:string){return /^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+"T12:00:00Z"))&&new Date(value+"T12:00:00Z").toISOString().slice(0,10)===value;}
function normalize(r:RecordValue){
  const first=str(r.firstName),last=str(r.lastName),arrival=str(r.arrival),departure=str(r.departure);
  const guests=Number(r.numAdult??0)+Number(r.numChild??0);
  return {id:id(r.id),propertyId:id(r.propertyId),roomId:id(r.roomId),arrival,departure,status:str(r.status).toLowerCase(),name:[first,last].filter(Boolean).join(" "),guests:Number.isSafeInteger(guests)&&guests>0?guests:0,channel:str(r.channel),reference:str(r.apiReference)};
}
export async function beds24Bookings(from:string,to:string){
  if(!validBedsDate(from)||!validBedsDate(to)||from>to||Date.parse(to)-Date.parse(from)>93*86400000)throw new Beds24Error("Escolha um período de até 93 dias.");
  return (await read("bookings",new URLSearchParams({arrivalFrom:from,arrivalTo:to}))).map(normalize).filter(r=>r.id);
}
export async function beds24Booking(bookingId:string){
  if(!id(bookingId))throw new Beds24Error("ID externo inválido.");
  return (await read("bookings",new URLSearchParams({id:bookingId}))).map(normalize).find(r=>r.id===bookingId);
}
