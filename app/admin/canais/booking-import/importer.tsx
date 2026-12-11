"use client";
import {useState} from "react";
import {parseHotelierCsv} from "../../../../lib/little-hotelier-csv";
import {importBookingCsv,type BookingCsvRow} from "./actions";
export default function Importer({rooms}:{rooms:{id:string;name:string;sharedRoom:boolean;capacity:number}[]}){
 const [rows,setRows]=useState<BookingCsvRow[]>([]),[error,setError]=useState(""),[busy,setBusy]=useState(false),[results,setResults]=useState<{ref:string;result:string}[]>([]);
 async function load(file:File){
  setError("");setRows([]);setResults([]);
  try{
   if(file.size>2000000)throw Error("Arquivo maior que 2 MB.");
   const data=parseHotelierCsv(await file.text()),header=data[0].map(s=>s.toLowerCase().trim());
   const required=["reservation reference","guest name","room type","arrival date","departure date","status","total guests","total amount","currency","units","payment status"];
   if(required.some(k=>!header.includes(k)))throw Error("Use o CSV Booking Moriah convertido, com os cabeçalhos originais.");
   if(data.length>101)throw Error("Limite de 100 reservas.");
   const parsed=data.slice(1).map(row=>{
    const get=(key:string)=>row[header.indexOf(key)]||"";
    if(get("currency")!=="BRL")throw Error("Arquivo deve estar em BRL.");
    const room=get("room type"),guests=Number(get("total guests")),units=Number(get("units"));
    const hostel=room==="Bunk Bed in Mixed Dormitory Room"&&units===guests;
    const matches=rooms.filter(r=>r.sharedRoom&&r.capacity>=guests);
    return {ref:get("reservation reference"),name:get("guest name"),room,arrival:get("arrival date"),departure:get("departure date"),status:get("status"),guests,units,totalCents:Math.round(Number(get("total amount"))*100),paymentLabel:get("payment status"),roomId:hostel&&matches.length===1?matches[0].id:""};
   });
   if(new Set(parsed.map(r=>r.ref)).size!==parsed.length)throw Error("Referências repetidas no arquivo.");
   setRows(parsed);
  }catch(e){setError(e instanceof Error?e.message:"Arquivo inválido.");}
 }
 async function run(){setBusy(true);setError("");try{setResults(await importBookingCsv(rows));}catch{setError("Não foi possível importar. Confira a sessão e o arquivo.");}finally{setBusy(false);}}
 return <section className="adminSectionCard"><h2>Importar arquivo Booking.com</h2><p>O hostel é vinculado quando identificado sem ambiguidade. Suítes genéricas e reservas mistas podem ficar sem vínculo até conferência. O estado confirmado na Booking é preservado na auditoria; novas reservas ficam pendentes no PMS e não bloqueiam automaticamente as vagas. Pagamento via Booking não significa pagamento recebido.</p><input type="file" accept=".csv,text/csv" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)void load(f);}}/>{error&&<p role="alert">{error}</p>}{rows.length>0&&<><h3>{rows.filter(r=>r.status==="confirmed").length} ativas · {rows.filter(r=>r.status==="cancelled").length} canceladas</h3><div style={{overflow:"auto",maxHeight:560}}><table className="adminTable"><thead><tr><th>Reserva</th><th>Datas</th><th>Tipo na Booking</th><th>Status</th><th>Vínculo no Moriah</th></tr></thead><tbody>{rows.map((r,i)=>{const hostel=r.room==="Bunk Bed in Mixed Dormitory Room"&&r.units===r.guests;const suite=!r.room.includes(",")&&!hostel&&r.units===1;return <tr key={r.ref}><td>{r.name}<small> #{r.ref}</small></td><td>{r.arrival} → {r.departure}</td><td>{r.room} · {r.guests} pessoas</td><td>{r.status==="confirmed"?"Ativa":"Cancelada"}</td><td>{r.status==="confirmed"&&(hostel||suite)?<select disabled={busy} value={r.roomId} onChange={e=>setRows(old=>old.map((x,j)=>i===j?{...x,roomId:e.target.value}:x))}><option value="">Conferir depois</option>{rooms.filter(x=>x.sharedRoom===hostel&&x.capacity>=r.guests).map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select>:"Sem vínculo automático"}</td></tr>})}</tbody></table></div><button type="button" disabled={busy} onClick={()=>{if(window.confirm("Importar "+rows.length+" registros no Premium, sem confirmar ou cancelar reservas locais automaticamente?"))void run();}}>{busy?"Importando...":"Importar reservas"}</button></>}{results.length>0&&<div role="status"><h3>Resultado</h3>{results.map((r,i)=><p key={i}>{r.ref}: {r.result}</p>)}</div>}</section>;
}
