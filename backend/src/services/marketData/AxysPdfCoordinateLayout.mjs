// Private fallback for original AXYS 29 Dec 2026 A4 report geometry.
// Poppler bounding boxes avoid dependence on Windows text layout column spacing.
// No XML entity resolution, web requests, or source publication.
const fail=code=>{throw Error(code)};
const decode=s=>s.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9A-Fa-f]+);/g,v=>{
 const special={"&amp;":"&","&lt;":"<","&gt;":">","&quot;":'"',"&apos;":"'"};
 return Object.hasOwn(special,v)?special[v]:String.fromCodePoint(v.startsWith("&#x")?parseInt(v.slice(3,-1),16):Number(v.slice(2,-1)));
});
const coord=(attrs,key)=>{
 const v=new RegExp('(?:^|\\s)'+key+'="([0-9]+(?:\\.[0-9]+)?)"').exec(attrs);
 return v?Number(v[1]):NaN;
};
function words(page){
 const list=[];
 for(const m of page.matchAll(/<word\b([^>]*)>([^<]*)<\/word>/g)){
   const w={text:decode(m[2]),x:coord(m[1],"xMin"),y:coord(m[1],"yMin"),x2:coord(m[1],"xMax"),y2:coord(m[1],"yMax")};
   if(![w.x,w.y,w.x2,w.y2].every(Number.isFinite)||w.x<0||w.y<0||w.x2<w.x||w.y2<w.y||w.text.length>200)fail("INVALID_WORD_GEOMETRY");
   list.push(w);
 }
 if(list.length<10||list.length>10000)fail("INVALID_WORD_COUNT");
 return list;
}
const join=ws=>ws.sort((a,b)=>a.x-b.x).map(w=>w.text).join(" ").trim();
const cell=(ws,a,b)=>join(ws.filter(w=>w.x>=a&&w.x<b));
function normalizedTitle(ws){
 const title=join(ws.filter(w=>w.y<30));
 if(!/^AXYS\s+Market\s+Pulse\s*[–—−-]\s*\d{1,2}\s*(st|nd|rd|th)\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{4}$/.test(title))fail("COORDINATE_REPORT_TITLE_UNRECOGNIZED");
 return title;
}
const sec=new Set(["AGRICULTURAL","AUTOMOBILES & ACCESSORIES","BANKING","COMMERCIAL AND SERVICES","CONSTRUCTION & ALLIED","ENERGY & PETROLEUM","INSURANCE","INVESTMENT","INVESTMENT SERVICES","MANUFACTURING & ALLIED","TELECOMMUNICATION"]);
export function axysBBoxToLayout(xml){
 if(typeof xml!=="string"||xml.length>4_000_000)fail("BOUNDED_BBOX_REQUIRED");
 // No general-purpose XML processing. Extract bounded, literal word elements
 // from the locally generated Poppler XHTML only.
 const pages=[...xml.matchAll(/<page\b([^>]*)>([\s\S]*?)<\/page>/g)];
 if(pages.length!==3||pages.some(p=>Math.abs(coord(p[1],"width")-595.32)>0.5||Math.abs(coord(p[1],"height")-841.92)>0.5||!Number.isFinite(coord(p[1],"width"))||!Number.isFinite(coord(p[1],"height"))))fail("AXYS_A4_GEOMETRY_REQUIRED");
 const data=pages.map(p=>words(p[2]));
 const titles=data.map(normalizedTitle);
 const bands=[];
 for(const w of data[2].filter(w=>w.y>=30).sort((a,b)=>a.y-b.y||a.x-b.x)){
   const prev=bands.at(-1);
   if(prev&&w.y-prev.y<=0.65)prev.words.push(w);else bands.push({y:w.y,words:[w]});
 }
 const rows=[];let foundEnd=false,sections=0,headerTop=0,headerBottom=0;
 for(const band of bands){
   const ws=band.words, name=cell(ws,0,85);
   if(name==="Market Average"){rows.push("Market Average ");foundEnd=true;break;}
   if(cell(ws,85,111)==="Current"&&cell(ws,355,386)==="Trailing"&&cell(ws,386,417)==="Dividend")headerTop++;
   if(cell(ws,85,111)==="Price"&&cell(ws,355,386)==="EPS"&&cell(ws,386,417)==="Per Share")headerBottom++;
   if(sec.has(name)){
     if(cell(ws,195,245)!=="Volumes Traded"||cell(ws,417,448)!=="P/E Ratio")fail("AXYS_COORDINATE_HEADER_INVALID");
     rows.push(name.padEnd(85)+"Volumes Traded".padEnd(88," ")+"P/E Ratio");sections++;continue;
   }
   if(!name||name==="Industry Median"||!sections)continue;
   const slots=[[name,0,38],[cell(ws,85,111),38,49],[cell(ws,195,245),85,101],[cell(ws,250,295),101,118],
     [cell(ws,355,386),145,159],[cell(ws,386,417),159,173],[cell(ws,417,448),173,191],
     [cell(ws,448,479),191,205],[cell(ws,479,508),205,217]];
   let line="";
   for(const [v,a,b] of slots){if(v.length>b-a)fail("AXYS_COORDINATE_CELL_OVERFLOW");line=line.padEnd(a)+v.padEnd(b-a);}
   rows.push(line);
 }
 if(!foundEnd||sections!==sec.size||headerTop!==sec.size||headerBottom!==sec.size)fail("AXYS_COORDINATE_TABLE_INCOMPLETE");
 // The header tokens below have been independently checked from coordinates.
 return titles[0]+"\n\f"+titles[1]+"\n\f"+titles[2]+"\nTrailing\nPer Share\n"+rows.join("\n")+"\n\f";
}
