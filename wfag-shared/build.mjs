import {build} from 'esbuild';
import {cp,mkdir,copyFile} from 'node:fs/promises';
await mkdir('dist/server',{recursive:true});
await cp('public','dist/public',{recursive:true});
await Promise.all([
 build({entryPoints:['src/client.js'],bundle:true,minify:true,outfile:'dist/public/client.js',target:'es2020',platform:'browser',format:'iife'}),
 build({entryPoints:['src/worker.ts'],bundle:true,minify:true,outfile:'dist/server/index.js',target:'es2022',platform:'neutral',format:'esm'}),
 copyFile(process.env.WFAG_FONT||'/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf','dist/public/wfag-font.ttf'),
 copyFile(process.env.WFAG_FONT_LICENSE||'/usr/share/doc/fonts-dejavu-core/copyright','dist/public/font-license.txt')
]);
