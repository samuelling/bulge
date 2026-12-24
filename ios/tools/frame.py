#!/usr/bin/env python3
"""frame.py <folder of raw pictures> <iphone|iphone-medium|ipad> <out folder> <Nunito 900 woff2> <Nunito 700 woff2>
Puts a caption over each raw simulator picture: 1206 x 2622 for the 6.3" iPhone (the size App Store Connect asks for first),
1320 x 2868 for the 6.9" one, 2064 x 2752 for the 13" iPad.
Needs playwright with Chrome. The lettering is Nunito (SIL Open Font License); in one word the middle letters swell, as in the logo."""
import asyncio, base64, pathlib, re, sys
from playwright.async_api import async_playwright
raw, kind, out, black, bold = sys.argv[1:6]; out = pathlib.Path(out); out.mkdir(parents=True, exist_ok=True); b64 = lambda p: base64.b64encode(pathlib.Path(p).read_bytes()).decode()
CAPTIONS = [('in-its-skull', 'Inflate a brain.', '*Leave* it in its skull.'), ('the-way-out', 'It finds', 'the *ways* out.'), ('pulled-apart', 'Take it out.', 'Pull it *apart*.'),
            ('lab', 'A working', '*fMRI* lab inside.'), ('tutorial', 'New to fMRI?', 'It *walks* you through.'), ('your-own', 'Bring your own *MRI*.', 'It stays on your device.')]
W, H, D = {'iphone': (440, 956, 3), 'iphone-medium': (402, 874, 3), 'ipad': (1032, 1376, 2)}[kind]
size, top, gap, wide, radius = (66, 62, 40, 842, 26) if kind == 'ipad' else [v * W / 440 for v in (37, 50, 24, 348, 30)]
def swell(line):
    def one(m):
        w, n = m.group(1), len(m.group(1)); mid = (n - 1) / 2; bits = []
        for i, c in enumerate(w): k = max(0, 1 - abs(i - mid) / (n / 2 + 0.4)); bits.append(f'<i style="font-size:{1 + 0.42 * k:.2f}em;color:color-mix(in srgb,#ece5d3,#ff8f9c {min(100, 40 + 75 * k):.0f}%)">{c}</i>')
        return '<b>' + ''.join(bits) + '</b>'
    return re.sub(r'\*(\w+)\*', one, line)
def page(pic, a, b): return f'''<style>@font-face{{font-family:N;font-weight:900;src:url(data:font/woff2;base64,{b64(black)})}}@font-face{{font-family:N;font-weight:700;src:url(data:font/woff2;base64,{b64(bold)})}}
*{{margin:0;box-sizing:border-box}}body{{width:{W}px;height:{H}px;overflow:hidden;background:radial-gradient(ellipse at 50% 30%,#3a3035 0%,#1c1a1d 48%,#0d0d0f 90%);font-family:N;text-align:center}}
h1{{position:absolute;left:0;right:0;top:{top}px;font-size:{size}px;font-weight:900;line-height:1.16;letter-spacing:-.01em;color:#ece5d3}}h1 span{{display:block;height:1.2em;line-height:1.2em;white-space:nowrap}}b{{font-weight:900}}i{{font-style:normal;line-height:0}}
.pic{{position:absolute;left:{(W - wide) / 2}px;top:{top + size * 2.4 + gap:.0f}px;width:{wide}px;height:{wide * (H / W if kind == 'ipad' else 956 / 440):.1f}px;border-radius:{radius}px;overflow:hidden;border:1px solid rgba(236,229,211,.28);box-shadow:0 18px 60px rgba(0,0,0,.6)}}img{{width:100%;height:100%;display:block}}</style>
<h1><span>{swell(a)}</span><span>{swell(b)}</span></h1><div class="pic"><img src="data:image/png;base64,{b64(pic)}"></div>'''
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox']); pg = await b.new_page(viewport={'width': W, 'height': H}, device_scale_factor=D); n = 0
        for key, x, y in CAPTIONS:
            pic = next(iter(sorted(pathlib.Path(raw).glob(f'*{key}.png'))), None)
            if not pic: print('no picture for', key); continue
            n += 1; await pg.set_content(page(pic, x, y)); await pg.evaluate('document.fonts.ready'); await pg.wait_for_timeout(150); await pg.screenshot(path=str(out / f'{n}-{key}.png')); over = await pg.evaluate("[...document.querySelectorAll('h1 span')].map(s=>{const r=document.createRange();r.selectNodeContents(s);const b=r.getBoundingClientRect();return [Math.round(b.left),Math.round(innerWidth-b.right)]})"); low = await pg.evaluate("Math.round(innerHeight-document.querySelector('.pic').getBoundingClientRect().bottom)"); print(n, key, 'margins of the lines', over, 'under the picture', low)
        await b.close()
asyncio.run(main())
