// node ios/tools/tour.mjs check|shots|camera  ->  the steps for a simulator run, as JSON (see Bulge/SelfCheck.swift)
// Each step: a bit of script to run in the page, how long to wait before the picture is taken, and whether to turn the device or open a file first.
const set = (id, v) => `{const e=document.getElementById('${id}');e.value=${v};e.dispatchEvent(new Event('input',{bubbles:true}))}`, click = (s) => `document.querySelector(${JSON.stringify(s)}).click();`;
const till = (test, s = 90) => `{const t=performance.now();while(!(${test})){if(performance.now()-t>${s * 1000})throw new Error('waited ${s} s for '+${JSON.stringify(test)});await new Promise(r=>setTimeout(r,120))}}`;
const tell = `return JSON.stringify({t:+viewer.t.toFixed(2),mode:viewer.skullMode,seq:viewer.active,fx:viewer.fx,ratio:viewer.renderer.getPixelRatio(),head:!!viewer.head,lab:lab.on?lab.key+'/'+lab.mode:'',size:[innerWidth,innerHeight],spill:document.documentElement.scrollWidth-innerWidth})`;
const soft = (test, s) => `{const t=performance.now();while(!(${test})&&performance.now()-t<${s * 1000})await new Promise(r=>setTimeout(r,120))}`;
const stopPlay = `document.getElementById('play').getAttribute('aria-label')==='Pause'&&document.getElementById('play').click();`, calm = `viewer.throb=false;`;
const start = till('window.ready||window.failed') + calm + stopPlay;
const openLab = (k) => `if(lab.on)lab.close();lab.open('${k}');` + till(`lab.on&&lab.key==='${k}'&&!lab.busyMsg&&lab.surf&&(lab.R.prf||lab.R.glm)`);
const show = (n) => `lab.tour.enter(${n});` + till(`lab.tour.ready`) + `if(!lab.tour.ok){lab.tour.click('show');` + till('lab.tour.ok') + '}';
const home = `if(lab.on)lab.close();` + till(`viewer.head&&!lab.on&&!document.getElementById('whoSub').textContent.includes('fetching')`);
const words = `const l=document.querySelector('.lab');`;
const check = [
  { name: 'start', js: start + `const g=viewer.renderer.getContext(),x=g.getExtension('WEBGL_debug_renderer_info');return JSON.stringify({app:window.BULGE_APP,failed:window.failed||'',secure:isSecureContext,camera:!!(navigator.mediaDevices&&navigator.mediaDevices.getUserMedia),gl:x?g.getParameter(x.UNMASKED_RENDERER_WEBGL):'',agent:navigator.userAgent,touch:!matchMedia('(hover: hover)').matches,corner:getComputedStyle(document.documentElement).getPropertyValue('--corner'),inset:['top','right','bottom','left'].map(k=>{const d=document.createElement('i');d.style.cssText='position:fixed;width:env(safe-area-inset-'+k+')';document.body.append(d);const w=d.offsetWidth;d.remove();return w}),size:[innerWidth,innerHeight,devicePixelRatio]})`, wait: 1 },
  { name: 'folded', js: set('t', 0) + tell }, { name: 'half', js: set('t', 550) + tell }, { name: 'full', js: set('t', 1000) + tell },
  { name: 'glass-map', js: click('#skullSeg [data-v=glass]') + click('#shadeSeg [data-v=map]') + tell, wait: 1 },
  { name: 'cutaway', js: click('#skullSeg [data-v=cut]') + click('#shadeSeg [data-v=natural]') + tell, wait: 1 },
  { name: 'no-skull', js: click('#skullSeg [data-v=off]') + till(`viewer.active==='free'`) + tell, wait: 1 },
  { name: 'pulled-apart', js: set('apart', 600) + tell, wait: 1 },
  { name: 'faceless', js: set('apart', 0) + click('#skullSeg [data-v=bone]') + click('#faceSeg [data-v=torn]') + till(`window.faced==='torn'`) + set('t', 700) + tell, wait: 1 },
  { name: 'about', js: click('#mark') + 'return document.querySelector("#about .card").scrollHeight' },
  { name: 'licenses', js: `document.getElementById('lic').open=true;` + till(`document.querySelector('#lic pre').textContent.length>5000`) + `document.getElementById('lic').scrollIntoView();return document.querySelector('#lic pre').textContent.length` },
  { name: 'camera', js: click('#aboutClose') + click('#btnCam') + soft(`cam.net&&!/Waking|Waiting|Fetching/.test(document.getElementById('camMsg').textContent)`, 60) + `return JSON.stringify({says:document.getElementById('camMsg').textContent,box:!document.getElementById('camBox').hidden,tracker:!!cam.net,picture:document.getElementById('camVid').videoWidth})`, wait: 3 },
  { name: 'camera-on-head', js: `if(document.getElementById('camBox').hidden)return 'no camera here';` + click('#camSeg [data-v=over]') + 'return cam.over', wait: 3 },
  { name: 'camera-no', js: click('#camSeg [data-v=room]') + `if(!document.getElementById('camBox').hidden)document.getElementById('camStop').click();document.getElementById('camBox').hidden=false;document.getElementById('camBox').className='camBox slim';document.getElementById('camMsg').textContent='Bulge is not allowed to use the camera. Tap here to change that in Settings.';const a=document.querySelector('.camPic').getBoundingClientRect(),b=document.getElementById('camMsg').getBoundingClientRect();return 'fits '+(b.top>=a.top-.5&&b.bottom<=a.bottom+.5)` },
  { name: 'lab-prf', js: `document.getElementById('camMsg').textContent='';document.getElementById('camBox').className='camBox';document.getElementById('camBox').hidden=true;` + click('#faceSeg [data-v=face]') + openLab('prf') + tell, wait: 1.5 },
  { name: 'lab-film', js: `document.querySelector('[data-do=film]').click();return !!lab.film`, wait: 3 },
  { name: 'lab-fit', js: `lab.stopFilm(true);const t=performance.now();lab.step=2;lab.render();lab.fitPrf();` + soft('lab.busyMsg', 3) + till('!lab.busyMsg', 400) + `return Math.round((performance.now()-t)/1000)+' s for a pRF fit; error: '+(lab.err||'none')`, wait: 1.5 },
  { name: 'lab-glm', js: openLab('glm') + tell, wait: 1.5 },
  { name: 'lab-glm-fit', js: `const t=performance.now();lab.step=2;lab.render();lab.fitGlm();` + soft('lab.busyMsg', 3) + till('!lab.busyMsg', 400) + `return Math.round((performance.now()-t)/1000)+' s for a GLM; error: '+(lab.err||'none')`, wait: 1.5 },
  { name: 'lab-workshop', js: `[...document.querySelectorAll('.lab button')].find(b=>b.textContent.trim()==='Workshop').click();return lab.mode`, wait: 1 },
  { name: 'tour-menu', js: `[...document.querySelectorAll('.lab button')].find(b=>b.textContent.trim()==='Tutorial').click();return lab.mode`, wait: 1 },
  ...[0, 1, 3, 4, 7, 10].map(k => ({ name: 'tour-faces-' + (k + 1), js: (k ? '' : `lab.tour.start('faces');` + till('lab.tour.ch&&lab.tour.ready')) + show(k) + tell, wait: 1.5 })),
  { name: 'tour-view-5', js: `lab.tour.start('view');` + till('lab.tour.ch&&lab.tour.ready') + show(4) + tell, wait: 1.5 },
  { name: 'side-lab', turn: 'side', js: soft('innerWidth>innerHeight', 20) + openLab('prf') + tell, wait: 1.5 },
  { name: 'side-start', js: home + set('t', 400) + tell, wait: 1.5 },
  { name: 'side-own', js: click('#btnOwn') + tell },
  { name: 'back-up', turn: 'up', js: `document.querySelector('#flow .x, #flowClose')?.click();` + soft('innerWidth<innerHeight', 20) + tell, wait: 1 },
  { name: 'mark-gone', js: soft(`document.getElementById('mega').classList.contains('gone')`, 40) + `return document.getElementById('mega').className`, wait: 3.2 },
  { name: 'pick', js: click('#btnOwn') + 'return 1' },
  { name: 'open-scan', open: 'scan.nii.gz', js: till(`!document.getElementById('step2').hidden||!document.getElementById('stepErr').hidden`, 200) + `return document.getElementById('s2stats').textContent||document.getElementById('errMsg').textContent`, wait: 0.8 },
  { name: 'inflating', js: `const t=performance.now();` + click('#goInflate') + till(`parseFloat(document.getElementById('flowBar').style.width)>72`, 400) + `return Math.round((performance.now()-t)/1000)+' s to the first frames'` },
  { name: 'own-done', js: `const t=performance.now();` + till('window.done===true||!document.getElementById("stepErr").hidden', 900) + stopPlay + set('t', 600) + `return Math.round((performance.now()-t)/1000)+' s more; '+document.getElementById('whoName').textContent`, wait: 1 },
  { name: 'own-lab', js: `await lab.open();return lab.key`, wait: 1 },
  { name: 'busy', js: `lab.close();localStorage.setItem('bulge.busy','scan.nii.gz');return 'the page is stopped after this'` },
];
// the pictures for the App Store: nothing bloody, because they are shown to everybody
const still = `if(!document.getElementById('quiet')){const q=document.createElement('style');q.id='quiet';q.textContent='.camBtn,.camBtn *,.camBtn *::before,.camBtn::before,.camBtn::after{animation:none!important}#mega,.lab .hello{display:none!important}';document.head.append(q)}`;
const look = (v) => click(`#viewSeg [data-v=${v}]`);
const shots = [
  { name: 'in-its-skull', js: start + still + click('#shadeSeg [data-v=map]') + set('t', 640) + look('three') + tell, wait: 3 },
  { name: 'the-way-out', js: click('#skullSeg [data-v=glass]') + set('t', 1000) + look('three') + tell, wait: 3 },
  { name: 'pulled-apart', js: click('#skullSeg [data-v=off]') + till(`viewer.active==='free'`) + click('#shadeSeg [data-v=natural]') + set('t', 1000) + set('apart', 560) + tell, wait: 3 },
  { name: 'lab', js: set('apart', 0) + openLab('prf') + click('#skullSeg [data-v=bone]') + click('#shadeSeg [data-v=map]') + soft(`viewer.surface==='skull'&&!lab.busyMsg`, 20) + set('t', 760) + tell, wait: 3 },
  { name: 'tutorial', js: click('#shadeSeg [data-v=natural]') + `lab.tour.start('faces');` + till('lab.tour.ch&&lab.tour.ready') + show(7) + tell, wait: 3 },
  { name: 'your-own', open: 'scan.nii.gz', js: click('#shadeSeg [data-v=map]') + till(`!document.getElementById('step2').hidden||!document.getElementById('stepErr').hidden`, 240) + tell, wait: 1.5 },
];
// the camera's own screens. A simulator's camera shows no face, so what the tracker would say is said for it
const row = (s) => `await new Promise(r=>setTimeout(r,${s * 1000}));const b=document.getElementById('camBox'),r=b.getBoundingClientRect(),v=document.querySelector('.camPic');return JSON.stringify({row:b.className,at:[r.left,r.top,r.right,r.bottom].map(Math.round),picture:+getComputedStyle(v).opacity>.5&&getComputedStyle(v).visibility!=='hidden',says:document.getElementById('camMsg').textContent,size:[innerWidth,innerHeight],spill:document.documentElement.scrollWidth-innerWidth})`;
const camera = [
  { name: 'before', js: start + set('t', 640) + tell, wait: 1 },
  { name: 'looking', js: click('#btnCam') + soft(`cam.net&&document.getElementById('camMsg').textContent.includes('Looking')`, 60) + row(1) },
  { name: 'found', js: `cam.say(null);` + row(3) },
  { name: 'on-my-head', js: click('#camSeg [data-v=over]') + row(1.5) },
  { name: 'lost', js: click('#camSeg [data-v=room]') + `cam.say('I’ve lost your face');` + row(3) },
  { name: 'found-sideways', turn: 'side', js: soft('innerWidth>innerHeight', 20) + `cam.say(null);` + row(3) },
  { name: 'stopped', turn: 'up', js: soft('innerWidth<innerHeight', 20) + click('#camStop') + tell, wait: 1.5 },
];
console.log(JSON.stringify({ shots, camera }[process.argv[2]] || check));
