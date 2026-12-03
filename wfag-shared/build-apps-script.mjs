import {mkdir,readFile,writeFile,copyFile} from 'node:fs/promises';
import './build.mjs';
const out='dist/apps-script';
await mkdir(out,{recursive:true});
for(const path of ['appsscript.json','Code.gs','DriveStore.gs'])await copyFile('apps-script/'+path,out+'/'+path);
const get=p=>readFile(p,'utf8');
const [style,client,bridge,base]=await Promise.all([get('dist/public/style.css'),get('dist/public/client.js'),get('apps-script/Bridge.js'),get('dist/public/index.html')]);
const font=(await readFile('dist/public/wfag-font.ttf')).toString('base64');
const index=base.replace(/<link [^>]*>/g,'').replace(/<script src="\/client\.js" defer><\/script>/,'')
  .replace('<img src="/icon.svg" width="45" height="45" alt="">','')
  .replace('</head>','<base target="_top"><style>'+style+'</style></head>')
  .replace('</body>',()=>'<script>window.WFAG_INVITE="<?!= invite ?>";window.WFAG_FONT_BASE64="'+font+'";\n'+bridge+'\n'+client.replace(/<\/script/gi,'<\\/script')+'</script><a href="https://dejavu-fonts.github.io/" hidden>DejaVu fonts</a></body>');
await writeFile(out+'/Index.html',index);
const bundle={files:await Promise.all([
 ['appsscript','JSON','appsscript.json'],['Code','SERVER_JS','Code.gs'],['DriveStore','SERVER_JS','DriveStore.gs'],['Index','HTML','Index.html']
].map(async ([name,type,file])=>({name,type,source:await get(out+'/'+file)})))};
await writeFile('dist/apps-script-project.json',JSON.stringify(bundle));
