import {build} from 'esbuild';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {Buffer} from 'node:buffer';
import {execFileSync} from 'node:child_process';
await mkdir('dist/server',{recursive:true});
const client=await build({entryPoints:['src/client.js'],bundle:true,minify:true,write:false,target:'es2020',platform:'browser',format:'iife'});
const assets={};
function add(path,data,mime){assets[path]={mime,data:Buffer.from(data).toString('base64')};}
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.webmanifest':'application/manifest+json','.svg':'image/svg+xml'};
for(const file of await readdir('public')){
 const ext=file.slice(file.lastIndexOf('.'));
 add(file==='index.html'?'/':'/'+file,await readFile('public/'+file),types[ext]||'application/octet-stream');
}
add('/client.js',client.outputFiles[0].contents,types['.js']);
const font=process.env.WFAG_FONT || '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
add('/wfag-font.ttf',await readFile(font),'font/ttf');
add('/font-license.txt',await readFile(process.env.WFAG_FONT_LICENSE||'/usr/share/doc/fonts-dejavu-core/copyright'),'text/plain; charset=utf-8');
for(const size of [192,512]){
 const png=execFileSync('python3',['-c',`import io,sys
from PIL import Image, ImageDraw, ImageFont
n=int(sys.argv[1]);img=Image.new('RGB',(n,n),'#ffdb59');d=ImageDraw.Draw(img)
f=ImageFont.truetype(sys.argv[2],n//5)
d.text((n/2,n/2),'WFAG',font=f,fill='#102d35',anchor='mm');out=io.BytesIO();img.save(out,format='PNG');sys.stdout.buffer.write(out.getvalue())`,String(size),font]);
 add('/icon-'+size+'.png',png,'image/png');
}
const virtual={name:'wfag-assets',setup(b){b.onResolve({filter:/^wfag:assets$/},()=>({path:'assets',namespace:'wfag'}));b.onLoad({filter:/.*/,namespace:'wfag'},()=>({contents:'export default '+JSON.stringify(assets),loader:'js'}));}};
await build({entryPoints:['src/worker.ts'],bundle:true,minify:true,outfile:'dist/server/index.js',target:'es2022',platform:'neutral',format:'esm',plugins:[virtual]});
