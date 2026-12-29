import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {BITZ_BOOKING_URL,bookingCtaProps,resolveBookingCtaHref} from "../lib/booking-engine.ts";
const source=(file)=>readFileSync(new URL("../"+file,import.meta.url),"utf8");

test("legacy reservation CTAs open official engine safely; unrelated links remain unchanged",()=>{
  for(const href of ["/reservar","/reservar?checkIn=2026-12-31","/reservar#busca",BITZ_BOOKING_URL]){
    assert.deepEqual(bookingCtaProps(href),{href:BITZ_BOOKING_URL,target:"_blank",rel:"noopener noreferrer"});
  }
  for(const href of ["/reservar/status","/reservar/obrigado","/blog","#hospedagem","https://example.org/evento"]){
    assert.equal(resolveBookingCtaHref(href),href);
    assert.deepEqual(bookingCtaProps(href),{href});
  }
});
test("public homepage and room detail never calculate or display independent PMS lodging rates",()=>{
  assert.doesNotMatch(source("app/page.tsx"),/quoteAccommodation|nightlyPrices/);
  assert.doesNotMatch(source("app/site-builder-renderer.tsx"),/nightlyPrices|room\.priceCents/);
  assert.doesNotMatch(source("app/hospedagens/[id]/page.tsx"),/priceCents/);
  for(const file of ["app/site-builder-renderer.tsx","app/hospedagens/[id]/page.tsx"]){
    assert.match(source(file),/BITZ_BOOKING_URL/);
    assert.match(source(file),/Tarifas atualizadas/);
  }
});
test("public widget validates token without querying stays or blocking beds, and booking is one click",()=>{
  const page=source("app/widget/calendario/[token]/page.tsx");
  const widget=source("app/widget/calendario/[token]/availability-widget.tsx");
  assert.match(page,/settings\?\.active\)notFound/);
  assert.doesNotMatch(page,/prisma\.accommodation|bookingLeads|manualBlocks|inventoryHolds|priceCents/);
  assert.doesNotMatch(widget,/blocked|useState|priceCents|disabled=/);
  assert.match(widget,/allowBooking&&<footer>/);
  assert.match(widget,/href=\{BITZ_BOOKING_URL\} target="_blank" rel="noopener noreferrer"/);
});
