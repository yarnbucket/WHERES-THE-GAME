import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html=fs.readFileSync(new URL("../../app.html",import.meta.url),"utf8");
// Small DOM fixture for the real reconciliation functions. Browser behavior is
// validated separately by the Playwright live workflow.
class Element {
  constructor(tag,attrs={},children=[]){
    this.nodeType=1;this.nodeName=tag.toUpperCase();this.attrs={...attrs};this.childNodes=[];
    children.forEach(child=>this.insertBefore(child,null));
  }
  get children(){return this.childNodes.filter(n=>n.nodeType===1)}
  get attributes(){return Object.entries(this.attrs).map(([name,value])=>({name,value}))}
  getAttribute(name){return this.attrs[name]??null}
  setAttribute(name,value){this.attrs[name]=String(value)}
  removeAttribute(name){delete this.attrs[name]}
  matches(selector){return selector.split(",").some(s=>s.trim().startsWith(".")&&(this.attrs.class||"").split(" ").includes(s.trim().slice(1)))}
  querySelector(selector){return this.children.find(n=>n.matches(selector.replace(":scope > ","")))||null}
  isEqualNode(other){return !!other&&this.nodeName===other.nodeName&&JSON.stringify(this.attrs)===JSON.stringify(other.attrs)&&this.childNodes.length===other.childNodes.length&&this.childNodes.every((n,i)=>n.isEqualNode(other.childNodes[i]))}
  insertBefore(node,ref){if(node===ref)return node;node.remove();const i=ref?this.childNodes.indexOf(ref):this.childNodes.length;assert.ok(i>=0);this.childNodes.splice(i,0,node);node.parentNode=this;return node}
  remove(){if(this.parentNode){const p=this.parentNode;p.childNodes.splice(p.childNodes.indexOf(this),1);this.parentNode=null}}
  replaceWith(node){const p=this.parentNode;p.insertBefore(node,this);this.remove()}
}
class Text {
  constructor(value){this.nodeType=3;this.nodeName="#text";this.nodeValue=value}
  isEqualNode(other){return other?.nodeType===3&&this.nodeValue===other.nodeValue}
  remove(){if(this.parentNode){const p=this.parentNode;p.childNodes.splice(p.childNodes.indexOf(this),1);this.parentNode=null}}
  replaceWith(node){const p=this.parentNode;p.insertBefore(node,this);this.remove()}
}
const el=(tag,attrs,...children)=>new Element(tag,attrs,children.map(c=>typeof c==="string"?new Text(c):c));
const logo=()=>el("span",{class:"team-mark"},el("span",{},"NY"),el("img",{src:"https://a.espncdn.com/logo.png"}));
const row=(key,score,channel="206",open=false)=>el("details",{"data-compact-game":key,...(open?{open:""}:{})},
  el("summary",{},el("span",{class:"compact-time"},score),el("span",{class:"compact-matchup"},logo()),el("span",{class:"compact-channel"},channel)),
  el("article",{"data-game-key":key},el("div",{class:"directv-box"},el("div",{class:"directv-channel"},channel))));
const section=(rows,cache=false)=>el("section",{class:"whats-section"},
  el("div",{class:"whats-section-head"},el("span",{class:"whats-count"},String(rows.length))),
  ...(cache?[el("p",{class:"schedule-snapshot-note"},"Saved schedule")]:[]),
  el("div",{class:"games compact-schedule"},...rows));
const list=s=>s.querySelector(".games");
function implementation(){
  const start=html.indexOf("function scheduleRowKey("),end=html.indexOf("let lastWhatsOnMarkup=");
  const context=vm.createContext({});
  if(start>=0)vm.runInContext(html.slice(start,end),context);
  return context.reconcileWhatsOnSection;
}
test("changed live score keeps the original row and loaded logo, and untouched game is reused",()=>{
  const reconcile=implementation();
  assert.equal(typeof reconcile,"function","schedule reconciliation must exist");
  const before=section([row("a","7 PM"),row("b","8 PM")],true),live=section([row("a","7 PM", "206",true),row("b","8 PM")],true);
  const first=list(live).children[0],second=list(live).children[1];
  const img=first.children[0].children[1].children[0].children[1];
  img.setAttribute("style","visibility:visible"); // browser logo-load side effect
  const next=section([row("a","LIVE 3–2","206",true),row("b","8 PM")]);
  assert.equal(reconcile(live,before,next),true);
  assert.equal(list(live).children[0],first);
  assert.equal(list(live).children[1],second);
  assert.equal(first.children[0].children[1].children[0].children[1],img);
  assert.equal(img.getAttribute("style"),"visibility:visible");
  assert.equal(first.children[0].children[0].childNodes[0].nodeValue,"LIVE 3–2");
  assert.equal(first.getAttribute("open"),"");
  assert.equal(live.querySelector(".schedule-snapshot-note"),null);
});
test("channel changes invalidate only the patched channel box and preserve team nodes",()=>{
  const reconcile=implementation();
  assert.equal(typeof reconcile,"function");
  const before=section([row("a","7 PM","206 / 209")]),live=section([row("a","7 PM","206 / 209")]);
  const game=list(live).children[0],mark=game.children[0].children[1];
  const article=game.children[1],oldBox=article.children[0];
  oldBox.setAttribute("data-multi-fixed","1");
  oldBox.insertBefore(el("div",{class:"directv-channel-list"},"206 / 209"),null);
  const after=section([row("a","7 PM","212")]);
  assert.equal(reconcile(live,before,after),true);
  assert.equal(list(live).children[0],game);
  assert.equal(game.children[0].children[1],mark);
  assert.notEqual(article.children[0],oldBox);
  assert.equal(article.children[0].getAttribute("data-multi-fixed"),null);
  assert.equal(article.children[0].children[0].childNodes[0].nodeValue,"212");
});
test("reorders existing cards, removes expired games and appends new rows",()=>{
  const reconcile=implementation();
  assert.equal(typeof reconcile,"function");
  const before=section([row("a","1"),row("b","2"),row("c","3")]);
  const live=section([row("a","1"),row("b","2"),row("c","3")]);
  const [a,b,c]=list(live).children;
  assert.equal(reconcile(live,before,section([row("c","3"),row("a","1"),row("d","4")])),true);
  assert.deepEqual(list(live).children.map(n=>n.getAttribute("data-compact-game")),["c","a","d"]);
  assert.equal(list(live).children[0],c);
  assert.equal(list(live).children[1],a);
  assert.equal(b.parentNode,null);
});
