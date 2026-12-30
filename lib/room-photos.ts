// Fotos oficiais dos quartos, embutidas no codigo como data URI JPEG
// (lib/room-photos-data/*.ts, base64) — a conexao de publicacao nao sobe
// arquivos binarios, entao as fotos viajam como texto junto do codigo.
// Substituem as imagens gravadas no banco/admin na exibicao publica:
// capa = primeira foto do quarto; galeria = fotos do quarto + areas comuns.
// Quartos sem correspondencia aqui mantem as imagens do banco.

import {AREA_COMUM_PHOTOS} from "./room-photos-data/area-comum";
import {AVIACAO_PHOTOS} from "./room-photos-data/aviacao";
import {CANTO_DO_FORTE_PHOTOS} from "./room-photos-data/canto-do-forte";
import {COMPARTILHADO_PHOTOS} from "./room-photos-data/compartilhado";
import {GUILHERMINA_PHOTOS} from "./room-photos-data/guilhermina";
import {MASTER_PHOTOS} from "./room-photos-data/master";

const COMMON_AREA_PHOTOS=AREA_COMUM_PHOTOS;

const ROOM_PHOTOS:Record<string,string[]>={
  // Quarto 1
  aviacao:AVIACAO_PHOTOS,
  // Quarto 2
  "canto-do-forte":CANTO_DO_FORTE_PHOTOS,
  // Quarto 3
  guilhermina:GUILHERMINA_PHOTOS,
  // Quarto 4 (suite com varanda)
  master:MASTER_PHOTOS,
  // Hostel / quarto compartilhado
  compartilhado:COMPARTILHADO_PHOTOS
};

function normalize(value:string){
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g,"")
    .toLowerCase();
}

// Identifica o quarto pelo nome cadastrado (ex.: "Suite Aviação",
// "Suíte Canto do Forte", "Suite Master", "Hostel") ou pela flag de
// compartilhado. Retorna null quando nao ha fotos oficiais para ele.
export function roomPhotoKey(room:{name?:string|null;sharedRoom?:boolean|null;roomNumber?:string|null}):string|null{
  const name=normalize(room.name||"");
  const number=String(room.roomNumber||"").replace(/\D/g,"").replace(/^0+(?=\d)/,"");
  if(!room.sharedRoom&&number==="1")return "aviacao";
  if(!room.sharedRoom&&number==="2")return "canto-do-forte";
  if(!room.sharedRoom&&number==="3")return "guilhermina";
  if(!room.sharedRoom&&number==="4")return "master";
  if(name.includes("aviacao"))return "aviacao";
  if(name.includes("canto do forte"))return "canto-do-forte";
  if(name.includes("guilhermina"))return "guilhermina";
  if(name.includes("master")||name.includes("varanda"))return "master";
  if(room.sharedRoom||name.includes("hostel")||name.includes("compartilhado"))return "compartilhado";
  return null;
}

export function officialRoomPhotos(room:{name?:string|null;sharedRoom?:boolean|null;roomNumber?:string|null}):string[]|null{
  const key=roomPhotoKey(room);
  if(!key)return null;
  return [...ROOM_PHOTOS[key],...COMMON_AREA_PHOTOS];
}

// Aplica as fotos oficiais sobre um registro de quarto (capa + galeria),
// preservando os demais campos. Sem correspondencia, devolve o original.
export function withOfficialRoomPhotos<T extends {name?:string|null;sharedRoom?:boolean|null;roomNumber?:string|null;coverImage?:string|null;galleryImages?:string[]}>(room:T):T{
  const photos=officialRoomPhotos(room);
  if(!photos||!photos.length)return room;
  return {...room,coverImage:photos[0],galleryImages:photos.slice(1)};
}
