// Fotos aprovadas no PR #123, servidas como JPEGs estáticos e cacheáveis.
// Preserva a prioridade das fotos oficiais sobre os campos de mídia do cadastro.
// A identidade original do quarto independe do idioma do visitante.

type RoomPhotoIdentity={name?:string|null;sharedRoom?:boolean|null;roomNumber?:string|null};

const COMMON_AREA_PHOTOS=[
  "/rooms/20261230/area-comum/01.jpg",
  "/rooms/20261230/area-comum/02.jpg",
  "/rooms/20261230/area-comum/03.jpg",
  "/rooms/20261230/area-comum/04.jpg",
  "/rooms/20261230/area-comum/05.jpg",
  "/rooms/20261230/area-comum/06.jpg"
];
const ROOM_PHOTOS:Record<string,string[]>={
  "aviacao": [
    "/rooms/20261230/aviacao/01.jpg"
  ],
  "canto-do-forte": [
    "/rooms/20261230/canto-do-forte/01.jpg",
    "/rooms/20261230/canto-do-forte/02.jpg"
  ],
  "compartilhado": [
    "/rooms/20261230/compartilhado/01.jpg",
    "/rooms/20261230/compartilhado/02.jpg",
    "/rooms/20261230/compartilhado/03.jpg",
    "/rooms/20261230/compartilhado/04.jpg",
    "/rooms/20261230/compartilhado/05.jpg",
    "/rooms/20261230/compartilhado/06.jpg",
    "/rooms/20261230/compartilhado/07.jpg",
    "/rooms/20261230/compartilhado/08.jpg"
  ],
  "guilhermina": [
    "/rooms/20261230/guilhermina/01.jpg"
  ],
  "master": [
    "/rooms/20261230/master/01.jpg",
    "/rooms/20261230/master/02.jpg",
    "/rooms/20261230/master/03.jpg",
    "/rooms/20261230/master/04.jpg",
    "/rooms/20261230/master/05.jpg",
    "/rooms/20261230/master/06.jpg"
  ]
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
export function roomPhotoKey(room:RoomPhotoIdentity):string|null{
  const name=normalize(room.name||"");
  const number=String(room.roomNumber||"").replace(/\D/g,"").replace(/^0+(?=\d)/,"");
  if(room.sharedRoom||name.includes("hostel")||name.includes("compartilhado"))return "compartilhado";
  if(name.includes("aviacao"))return "aviacao";
  if(name.includes("canto do forte"))return "canto-do-forte";
  if(name.includes("guilhermina"))return "guilhermina";
  if(name.includes("master")||name.includes("varanda"))return "master";
  // O nome cadastrado tem precedência: números podem se repetir entre suítes.
  if(number==="1")return "aviacao";
  if(number==="2")return "canto-do-forte";
  if(number==="3")return "guilhermina";
  if(number==="4")return "master";
  return null;
}

export function officialRoomPhotos(room:RoomPhotoIdentity):string[]|null{
  const key=roomPhotoKey(room);
  if(!key)return null;
  return [...ROOM_PHOTOS[key],...COMMON_AREA_PHOTOS];
}

// Aplica as fotos oficiais sobre um registro de quarto (capa + galeria),
// preservando os demais campos. Sem correspondencia, devolve o original.
export function withOfficialRoomPhotos<T extends {name?:string|null;sharedRoom?:boolean|null;roomNumber?:string|null;coverImage?:string|null;galleryImages?:string[]}>(room:T,identity:RoomPhotoIdentity=room):T{
  const photos=officialRoomPhotos(identity);
  if(!photos||!photos.length)return room;
  return {...room,coverImage:photos[0],galleryImages:photos.slice(1)};
}
