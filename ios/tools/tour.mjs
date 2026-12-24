// node ios/tools/tour.mjs check|shots  ->  the steps for a simulator run, as JSON (see Bulge/SelfCheck.swift)
// Each step: a bit of script to run in the page, how long to wait before the picture is taken, and whether to turn the device or open a file first.
const set = (id, v) => `{const e=document.getElementById('${id}');e.value=${v};e.dispatchEvent(new Event('input',{bubbles:true}))}`, click = (s) => `document.querySelector(${JSON.stringify(s)}).click();`;
const till = (test, s = 90) => `{const t=performance.now();while(!(${test})){if(performance.now()-t>${s * 1000})throw new Error('waited ${s} s for '+${JSON.stringify(test)});await new Promise(r=>setTimeout(r,120))}}`;
const tell = `return JSON.stringify({t:+viewer.t.toFixed(2),mode:viewer.skullMode,seq:viewer.active,fx:viewer.fx,ratio:viewer.renderer.getPixelRatio(),head:!!viewer.head,lab:lab.on?lab.key+'/'+lab.mode:'',size:[innerWidth,innerHeight],spill:document.documentElement.scrollWidth-innerWidth})`;
const start = till('window.ready||window.failed') + `viewer.throb=false;S=null;` .replace('S=null;', '') + `document.getElementById('play').getAttribute('aria-label')==='Pause'&&document.getElementById('play').click();`;
const openLab = (k) => `if(lab.on)lab.close();lab.open('${k}');` + till(`lab.on&&lab.key==='${k}'&&!lab.busyMsg&&lab.surf&&(lab.R.${k}||lab.R.prf||lab.R.glm)`);
const show = (n) => `lab.tour.enter(${n});` + till(`lab.tour.ready`) + `if(!lab.tour.ok){lab.tour.click('show');` + till('lab.tour.ok') + '}';
const check = [
  { name: 'start', js: start + `const g=viewer.renderer.getContext(),x=g.getExtension('WEBGL_debug_renderer_info');return JSON.stringify({app:window.BULGE_APP,failed:window.failed||'',secure:isSecureContext,camera:!!(navigator.mediaDevices&&navigator.mediaDevices.getUserMedia),gl:x?g.getParameter(x.UNMASKED_RENDERER_WEBGL):'',agent:navigator.userAgent,inset:['top','right','bottom','left'].map(k=>{const d=document.createElement('i');d.style.cssText='position:fixed;width:env(safe-area-inset-'+k+')';document.body.append(d);const w=d.offsetWidth;d.remove();return w}),size:[innerWidth,innerHeight,devicePixelRatio]})`, wait: 1.5 },
  { name: 'half', js: set('t', 550) + tell, wait: 1.5 }, { name: 'full', js: set('t', 1000) + tell, wait: 1.5 },
  { name: 'glass-map', js: click('#skullSeg [data-v=glass]') + click('#shadeSeg [data-v=map]') + tell, wait: 1.5 },
  { name: 'cutaway', js: click('#skullSeg [data-v=cut]') + click('#shadeSeg [data-v=natural]') + tell, wait: 1.5 },
  { name: 'no-skull', js: click('#skullSeg [data-v=off]') + till(`viewer.active==='free'`) + tell, wait: 1.5 },
  { name: 'pulled-apart', js: set('apart', 600) + tell, wait: 2 },
  { name: 'faceless', js: set('apart', 0) + click('#skullSeg [data-v=bone]') + click('#faceSeg [data-v=torn]') + till(`window.faced==='torn'`) + set('t', 700) + tell, wait: 1.5 },
  { name: 'about', js: click('#mark') + `document.getElementById('lic').open=true;` + till(`document.querySelector('#lic pre').textContent.length>5000`) + `document.getElementById('lic').scrollIntoView();return document.querySelector('#lic pre').textContent.length` },
  { name: 'camera', js: click('#aboutClose') + `if(!document.querySelector('.camBtn')||!navigator.mediaDevices)return 'no camera here';` + click('#btnCam') + `await new Promise(r=>setTimeout(r,9000));const m=document.getElementById('camMsg').textContent;return JSON.stringify({says:m,box:!document.getElementById('camBox').hidden,tracker:!!cam.net})`, wait: 0.5 },
  { name: 'pick', js: `if(!document.getElementById('camBox').hidden)document.getElementById('camStop').click();` + click('#btnOwn') + 'return 1' },
  { name: 'open-scan', open: 'scan.nii.gz', js: till(`!document.getElementById('step2').hidden||!document.getElementById('stepErr').hidden`, 200) + `return document.getElementById('s2stats').textContent||document.getElementById('errMsg').textContent`, wait: 0.8 },
  { name: 'inflating', js: `const t=performance.now();` + click('#goInflate') + till(`document.querySelectorAll('#flowBar').length&&parseFloat(document.getElementById('flowBar').style.width)>72`, 400) + `return Math.round((performance.now()-t)/1000)+' s to the first frames'` },
  { name: 'own-done', js: `const t=performance.now();` + till('window.done===true||!document.getElementById("stepErr").hidden', 900) + `document.getElementById('play').getAttribute('aria-label')==='Pause'&&document.getElementById('play').click();` + set('t', 600) + `return Math.round((performance.now()-t)/1000)+' s more; '+document.getElementById('whoName').textContent`, wait: 1.5 },
  { name: 'lab-prf', js: openLab('prf') + tell, wait: 2.5 }, { name: 'lab-film', js: `const b=document.querySelector('.labBody [data-do=film],[data-do=film]');b&&b.click();` + tell, wait: 3 },
  { name: 'lab-fit', js: `lab.stopFilm&&lab.stopFilm();const t=performance.now();lab.go(3);const b=document.querySelector('.labFoot .primary');b&&b.click();await new Promise(r=>setTimeout(r,800));` + till('!lab.busyMsg', 300) + `return (b?b.textContent:'no button')+': '+Math.round((performance.now()-t)/1000)+' s'`, wait: 2 },
  { name: 'lab-glm', js: openLab('glm') + tell, wait: 2.5 },
  { name: 'tour-menu', js: `lab.mode='steps';` + `document.querySelector('.labTop .seg button').click();return document.querySelector('.coach,.labBody').textContent.slice(0,80)`, wait: 1 },
  ...[0, 2, 5, 7, 10].map(k => ({ name: 'tour-faces-' + (k + 1), js: (k ? '' : `lab.tour.start('faces');` + till('lab.tour.ch&&lab.tour.ready')) + show(k) + tell, wait: 2 })),
  { name: 'side-lab', turn: 'side', js: `lab.quit&&0;` + openLab('prf') + tell, wait: 2.5 },
  { name: 'side-start', js: `lab.close();` + till(`viewer.head&&!lab.on&&!document.getElementById('whoSub').textContent.includes('fetching')`) + set('t', 400) + tell, wait: 3 },
  { name: 'back-up', turn: 'up', js: tell, wait: 2 },
  { name: 'mark-gone', js: `const t=performance.now();` + till(`document.getElementById('mega').classList.contains('gone')`, 60) + `return Math.round((performance.now()-t)/1000)+' s'`, wait: 3.2 },
];
const what = process.argv[2] || 'check';
console.log(JSON.stringify(what === 'check' ? check : check.slice(0, 3)));
