// CSV parser for the authorised Little Hotelier reservation export.
export function parseHotelierCsv(input:string):string[][]{
  const s=input.replace(/^\uFEFF/,"");if(s.length>2000000)throw Error("Arquivo maior que 2 MB.");
  const first=s.split(/\r?\n/,1)[0];let delimiter=",",max=-1;
  for(const d of [",",";","\t"]){let n=0,q=false;for(const c of first){if(c==='"')q=!q;else if(c===d&&!q)n++;}if(n>max){max=n;delimiter=d;}}
  const rows:string[][]=[];let row:string[]=[],cell="",quoted=false,closed=false;
  const push=()=>{row.push(cell.trim());cell="";closed=false;};
  const finish=()=>{push();if(row.some(Boolean))rows.push(row);row=[];if(rows.length>1501)throw Error("Limite de 1500 linhas por arquivo.");};
  for(let i=0;i<s.length;i++){const c=s[i];if(quoted){if(c==='"'){if(s[i+1]==='"'){cell+='"';i++;}else{quoted=false;closed=true;}}else cell+=c;}
    else if(c===delimiter)push();else if(c==="\r"||c==="\n"){if(c==="\r"&&s[i+1]==="\n")i++;finish();}
    else if(c==='"'&&!cell&&!closed)quoted=true;else if(closed&&c.trim())throw Error("CSV com aspas inválidas.");else cell+=c;
  }
  if(quoted)throw Error("CSV com aspas não fechadas.");if(row.length||cell)finish();if(rows.length<2)throw Error("Arquivo sem reservas.");if(rows.some(r=>r.length!==rows[0].length))throw Error("Colunas inconsistentes. Exporte novamente em CSV.");
  return rows;
}
export const normalizeHotelier=(s:string)=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
export function hotelierDate(s:string,format:"DMY"|"MDY"){
  let iso=s.trim();const m=iso.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  if(m)iso=m[3]+"-"+(format==="DMY"?m[2]:m[1]).padStart(2,"0")+"-"+(format==="DMY"?m[1]:m[2]).padStart(2,"0");
  if(!/^\d{4}-\d{2}-\d{2}$/.test(iso))return "";
  const d=new Date(iso+"T00:00:00Z");return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===iso?iso:"";
}
export type HotelierRow={ref:string;name:string;email:string;room:string;roomId:string;arrival:string;departure:string;status:string;guests:string;channel:string;total:string;paid:string;currency:string};
export const hotelierActive=(s:string)=>["confirmed","new","reserved","booked","confirmada","confirmado","reservado","reservada","nova","novo","checked in","check in","hospedado","hospedada"].includes(normalizeHotelier(s));
