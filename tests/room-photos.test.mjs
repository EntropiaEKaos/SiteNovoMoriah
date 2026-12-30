import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {officialRoomPhotos,roomPhotoKey,withOfficialRoomPhotos} from "../lib/room-photos.ts";

const rooms=[
  [{name:"Suíte Aviação",roomNumber:"01"},"aviacao",1],
  [{name:"Suíte Canto do Forte",roomNumber:"2"},"canto-do-forte",2],
  [{name:"Suíte Guilhermina",roomNumber:"3"},"guilhermina",1],
  [{name:"Suíte Master",roomNumber:"4"},"master",6],
  [{name:"Hostel",roomNumber:"1",sharedRoom:true},"compartilhado",8],
];

test("all five accommodations receive their exact cover and all six shared-area JPEGs",()=>{
  const unique=new Set();
  for(const [room,key,count] of rooms){
    assert.equal(roomPhotoKey(room),key);
    const photos=officialRoomPhotos(room);
    assert.equal(photos.length,count+6);
    assert.equal(photos[0],"/rooms/20261230/"+key+"/01.jpg");
    assert.equal(photos.filter(url=>url.includes("/area-comum/")).length,6);
    for(const url of photos){
      assert.match(url,/^\/rooms\/20261230\/[a-z-]+\/\d{2}\.jpg$/);
      const jpeg=readFileSync(new URL("../public"+url,import.meta.url));
      assert.equal(jpeg[0],0xff);assert.equal(jpeg[1],0xd8);
      assert.equal(jpeg[jpeg.length-2],0xff);assert.equal(jpeg[jpeg.length-1],0xd9);
      unique.add(url);
    }
  }
  assert.equal(unique.size,24);
});
test("room identification remains correct across translations and preserves business fields",()=>{
  const identity={name:"Suíte Aviação",roomNumber:null};
  const translated={name:"Aviation Suite",roomNumber:null,priceCents:12300,capacity:2,coverImage:"old",galleryImages:["old"],active:true};
  const mapped=withOfficialRoomPhotos(translated,identity);
  assert.equal(mapped.coverImage,"/rooms/20261230/aviacao/01.jpg");
  assert.equal(mapped.name,"Aviation Suite");
  assert.equal(mapped.priceCents,12300);
  assert.equal(mapped.capacity,2);
  assert.equal(mapped.active,true);
  assert.equal(mapped.galleryImages.length,6);
  assert.equal(translated.coverImage,"old");
  const unknown={name:"Novo apartamento",roomNumber:"99",coverImage:"custom",galleryImages:["custom"]};
  assert.equal(withOfficialRoomPhotos(unknown),unknown);
});
test("mobile accommodation gallery has no hidden tile and lazy-loads all photographs",()=>{
  const page=readFileSync(new URL("../app/hospedagens/[id]/page.tsx",import.meta.url),"utf8");
  assert.match(page,/className="roomPhotoGrid"/);
  assert.match(page,/loading="lazy" decoding="async"/);
  assert.doesNotMatch(page,/siteGalleryTile tile-/);
});

// Produção: as quatro suítes têm o mesmo número cadastrado.
test("room names win over a reused roomNumber in production",()=>{
  for(const [room,key] of rooms){
    assert.equal(roomPhotoKey({...room,roomNumber:"1"}),key);
  }
  assert.equal(roomPhotoKey({name:"Suite Guilhermina",roomNumber:"1"}),"guilhermina");
  assert.equal(roomPhotoKey({name:"Suite Master",roomNumber:"1"}),"master");
  assert.equal(roomPhotoKey({name:"Suíte Canto do Forte",roomNumber:"1"}),"canto-do-forte");
});
