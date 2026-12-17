import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html=fs.readFileSync(new URL("../../app.html",import.meta.url),"utf8");
function harness(saved){
  const storage=new Map(saved===undefined?[]:[["wtg-developer-mode",saved]]);
  let change;
  const setting={checked:false,addEventListener(type,handler){assert.equal(type,"change");change=handler}};
  const children=[];
  const statusBox={
    style:{setProperty(){}},className:"status",_text:"",
    set textContent(value){this._text=value;children.length=0},get textContent(){return this._text},
    appendChild(child){children.push(child)}
  };
  const context=vm.createContext({
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
    document:{getElementById:id=>id==="developerModeSetting"?setting:null,createElement:()=>({})},
    statusBox,updateDateMeta(){},gamesList:{querySelector:()=>null}
  });
  const settingsStart=html.indexOf("let developerMode=");
  if(settingsStart!==-1)vm.runInContext(html.slice(settingsStart,html.indexOf("const layoutSetting",settingsStart)),context);
  vm.runInContext(html.slice(html.indexOf("function showScheduleProgress("),html.indexOf("function setScheduleView(")),context);
  return {context,setting,statusBox,children,storage,toggle(checked){setting.checked=checked;change?.()}};
}

test("new installs default to a plain loading message without a progress bar",()=>{
  const {context,setting,statusBox,children}=harness();
  context.showScheduleProgress("Checking core sports…",42);
  assert.equal(setting.checked,false);
  assert.equal(statusBox.className,"status schedule-loading");
  assert.equal(statusBox.textContent,"Loading live sports…");
  assert.equal(children.length,0);
});

test("saved developer mode restores the detailed progress bar",()=>{
  const {context,setting,statusBox,children}=harness("on");
  context.showScheduleProgress("Checking core sports…",42);
  assert.equal(setting.checked,true);
  assert.equal(statusBox.className,"status schedule-progress");
  assert.equal(children[0].textContent,"42%");
});

test("developer toggle persists and immediately updates an active load",()=>{
  const h=harness();
  h.context.showScheduleProgress("Loading more sports…",65);
  h.toggle(true);
  assert.equal(h.storage.get("wtg-developer-mode"),"on");
  assert.equal(h.children[0].textContent,"65%");
  h.toggle(false);
  assert.equal(h.storage.get("wtg-developer-mode"),"off");
  assert.equal(h.statusBox.className,"status schedule-loading");
  assert.equal(h.children.length,0);
});

test("toggling developer mode after completion or an error never revives progress",()=>{
  const h=harness("on");
  h.context.showScheduleProgress("Loading more sports…",65);
  h.context.hideStatus();
  h.toggle(false);
  assert.equal(h.statusBox.style.display,"none");
  h.context.setStatus("Could not load live games.");
  h.toggle(true);
  assert.equal(h.statusBox.className,"status");
  assert.equal(h.statusBox.textContent,"Could not load live games.");
  assert.equal(h.statusBox.style.display,"block");
});
