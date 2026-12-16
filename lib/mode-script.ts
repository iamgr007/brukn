// Runs inline in <head>, before the first paint (see app/layout.tsx).
//
// It decides the layout mode so nothing jumps after load:
//   data-mode="3d"    the pinned 3D story (WebGL2 available, motion allowed, no data-saver, not a short
//                     landscape screen: a phone on its side has no room for the hero copy and the film)
//   data-mode="plain" the same content as ordinary stacked sections
// and marks that JavaScript is running (data-js). If the app then never starts (scripts
// blocked, very old browser), the failsafe puts everything back to the plain layout and
// returns to the section the visitor jumped to (#waitlist from an ad's button), if any.
//
// Kept as a plain string of ES5 so it runs everywhere, however old the browser.

export const MODE_SCRIPT = `(function(){
var d=document.documentElement,w=window;
var s=w.__BRUKN__={mode:"plain",booted:false,fallback:function(){s.mode="plain";d.setAttribute("data-mode","plain");w.__BRUKN_READY__=true}};
w.__BRUKN_READY__=false;
d.setAttribute("data-js","1");
try{
var calm=w.matchMedia&&w.matchMedia("(prefers-reduced-motion: reduce)").matches;
var gl2="WebGL2RenderingContext" in w;
var off=/[?&]3d=0(&|$)/.test(location.search);
var c=navigator.connection||{};
var lean=c.saveData===true||/(^|-)2g$/.test(c.effectiveType||"");
var flat=w.innerHeight<500&&w.innerWidth>w.innerHeight;
if(!calm&&gl2&&!off&&!lean&&!flat)s.mode="3d";
}catch(e){}
d.setAttribute("data-mode",s.mode);
function check(){if(!s.booted){d.removeAttribute("data-js");s.fallback();var h=location.hash.slice(1),t=h&&document.getElementById(h);if(t)t.scrollIntoView()}}
w.addEventListener("load",function(){setTimeout(check,4000)});
setTimeout(check,15000);
})();`;
