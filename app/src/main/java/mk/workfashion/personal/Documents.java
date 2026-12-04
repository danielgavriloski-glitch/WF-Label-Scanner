package mk.workfashion.personal;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.net.Uri;
import android.provider.OpenableColumns;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.UUID;
import java.util.zip.*;

/** Private, persistent document bytes; only metadata goes into the small JSON state. */
final class Documents {
 static final String LEGACY_ARCHIVE="wfag-legacy-backup";
 static final long MAX_FILE=25L*1024*1024,MAX_ARCHIVE=1024L*1024*1024;
 static File directory(Context c){File d=new File(c.getFilesDir(),"documents");if(!d.exists()&&!d.mkdirs())throw new IllegalStateException("Нема простор за документите.");return d;}
 static File file(Context c,String id)throws IOException{if(id==null||!id.matches("[a-f0-9]{32}\\.[a-z0-9]{1,8}"))throw new IOException("Невалиден документ.");return new File(directory(c),id);}
 static String unique(String extension){return UUID.randomUUID().toString().replace("-","")+"."+extension;}
 static String mime(String name){String s=name.toLowerCase(java.util.Locale.ROOT);if(s.endsWith(".jpg")||s.endsWith(".jpeg"))return "image/jpeg";if(s.endsWith(".png"))return "image/png";if(s.endsWith(".webp"))return "image/webp";if(s.endsWith(".pdf"))return "application/pdf";if(s.endsWith(".docx"))return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";if(s.endsWith(".xlsx"))return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";if(s.endsWith(".doc"))return "application/msword";if(s.endsWith(".xls"))return "application/vnd.ms-excel";if(s.endsWith(".txt"))return "text/plain";return "application/octet-stream";}
 static String hash(File f)throws Exception{MessageDigest md=MessageDigest.getInstance("SHA-256");try(InputStream in=new FileInputStream(f)){byte[] b=new byte[32768];int n;while((n=in.read(b))!=-1)md.update(b,0,n);}StringBuilder s=new StringBuilder();for(byte b:md.digest())s.append(String.format(java.util.Locale.ROOT,"%02x",b&255));return s.toString();}
 static void transfer(InputStream in,OutputStream out,long max)throws Exception{byte[] b=new byte[32768];long total=0;int n;while((n=in.read(b))!=-1){total+=n;if(total>max)throw new IOException("Документот е преголем (најмногу 25 MB по датотека).");out.write(b,0,n);}}
 static JSONObject metadata(File f,String name)throws Exception{if(f.length()<1||f.length()>MAX_FILE)throw new IOException("Документот е празен или преголем.");JSONObject d=new JSONObject();d.put("id","doc_"+UUID.randomUUID().toString());d.put("fileId",f.getName());d.put("name",name.length()>250?name.substring(0,250):name);d.put("mime",mime(f.getName()));d.put("bytes",f.length());d.put("sha256",hash(f));return d;}
 static Bitmap image(Context c,Uri uri)throws Exception{
  BitmapFactory.Options o=new BitmapFactory.Options();o.inJustDecodeBounds=true;try(InputStream in=c.getContentResolver().openInputStream(uri)){BitmapFactory.decodeStream(in,null,o);}if(o.outWidth<1||o.outHeight<1)throw new IOException("Сликата не се прочита.");o.inJustDecodeBounds=false;o.inSampleSize=1;while(Math.max(o.outWidth,o.outHeight)/o.inSampleSize>3200)o.inSampleSize*=2;
  Bitmap b;try(InputStream in=c.getContentResolver().openInputStream(uri)){b=BitmapFactory.decodeStream(in,null,o);}if(b==null)throw new IOException("Сликата не се прочита.");
  try(InputStream in=c.getContentResolver().openInputStream(uri)){int orientation=new ExifInterface(in).getAttributeInt(ExifInterface.TAG_ORIENTATION,ExifInterface.ORIENTATION_NORMAL);Matrix m=new Matrix();if(orientation==6)m.postRotate(90);else if(orientation==3)m.postRotate(180);else if(orientation==8)m.postRotate(270);else if(orientation==2)m.postScale(-1,1);else if(orientation==4)m.postScale(1,-1);else if(orientation==5){m.postRotate(90);m.postScale(-1,1);}else if(orientation==7){m.postRotate(270);m.postScale(-1,1);}if(!m.isIdentity()){Bitmap r=Bitmap.createBitmap(b,0,0,b.getWidth(),b.getHeight(),m,true);if(r!=b)b.recycle();b=r;}}catch(IOException ignored){}
  return b;
 }
 static void writeJpeg(Bitmap source,File output)throws Exception{Bitmap b=source;int longest=Math.max(b.getWidth(),b.getHeight());if(longest>2600)b=Bitmap.createScaledBitmap(b,Math.max(1,b.getWidth()*2600/longest),Math.max(1,b.getHeight()*2600/longest),true);try(FileOutputStream out=new FileOutputStream(output)){if(!b.compress(Bitmap.CompressFormat.JPEG,86,out))throw new IOException("Скенот не се зачува.");out.getFD().sync();}finally{if(b!=source)b.recycle();}}
 static JSONObject importFile(Context c,Uri uri)throws Exception{
  String name="Документ";try(android.database.Cursor cur=c.getContentResolver().query(uri,new String[]{OpenableColumns.DISPLAY_NAME},null,null,null)){if(cur!=null&&cur.moveToFirst())name=cur.getString(0);}if(name==null||name.trim().isEmpty())name="Документ";String type=c.getContentResolver().getType(uri);String ext=name.contains(".")?name.substring(name.lastIndexOf('.')+1).toLowerCase(java.util.Locale.ROOT):"";
  boolean image=(type!=null&&type.startsWith("image/"))||ext.matches("jpg|jpeg|png|webp|heic|heif");if(image)ext="jpg";else if(!ext.matches("pdf|docx|xlsx|doc|xls|txt"))throw new IOException("Избери слика, PDF, Word, Excel или текстуален документ.");
  File f=file(c,unique(ext));try{if(image){Bitmap b=image(c,uri);try{writeJpeg(b,f);}finally{b.recycle();}if(!name.toLowerCase(java.util.Locale.ROOT).endsWith(".jpg"))name=name+".jpg";}else try(InputStream in=c.getContentResolver().openInputStream(uri);FileOutputStream out=new FileOutputStream(f)){if(in==null)throw new IOException("Нема пристап до документот.");transfer(in,out,MAX_FILE);out.getFD().sync();}return metadata(f,name);}catch(Exception e){f.delete();throw e;}
 }
 static JSONArray documentList(JSONObject state)throws Exception{JSONArray result=new JSONArray();JSONObject log=state.optJSONObject("warehouseLog");JSONArray visits=log==null?null:log.optJSONArray("visits");for(int i=0;visits!=null&&i<visits.length();i++){JSONArray docs=visits.getJSONObject(i).optJSONArray("documents");for(int j=0;docs!=null&&j<docs.length();j++)result.put(docs.getJSONObject(j));}return result;}
 static boolean available(Context c,JSONObject log,File stage){try{JSONObject s=new JSONObject();s.put("warehouseLog",log);JSONArray docs=documentList(s);for(int i=0;i<docs.length();i++){JSONObject d=docs.getJSONObject(i);File f=file(c,d.getString("fileId"));if(!f.exists()&&stage!=null)f=new File(stage,"documents/"+d.getString("fileId"));if(!f.isFile()||f.length()!=d.getLong("bytes")||!hash(f).equalsIgnoreCase(d.getString("sha256")))return false;}return true;}catch(Exception e){return false;}}
 static void exportArchive(Context c,OutputStream output,String state,String gps)throws Exception{JSONObject s=new JSONObject(state);JSONArray docs=documentList(s);if(s.has("warehouseLog")&&!available(c,s.getJSONObject("warehouseLog"),null))throw new IOException("Недостасува документ. Бекапот не е завршен.");try(ZipOutputStream out=new ZipOutputStream(output)){putText(out,"state.json",state);putText(out,"gps.json",gps);java.util.Set<String> seen=new java.util.HashSet<>();for(int i=0;i<docs.length();i++){String name=docs.getJSONObject(i).getString("fileId");if(!seen.add(name))continue;out.putNextEntry(new ZipEntry("documents/"+name));try(InputStream in=new FileInputStream(file(c,name))){transfer(in,out,MAX_FILE);}out.closeEntry();}exportLegacy(out,new File(c.getFilesDir(),LEGACY_ARCHIVE),"");}}
 static void putText(ZipOutputStream out,String name,String text)throws Exception{out.putNextEntry(new ZipEntry(name));out.write(text.getBytes(StandardCharsets.UTF_8));out.closeEntry();}
 static boolean legacyEntry(String name){
  if(name.equals("notifications.json")||name.equals("backup-info.json"))return true;
  if(!name.startsWith("extras/")||name.length()>500)return false;
  String[] parts=name.substring(7).split("/",-1);
  if(parts.length>12)return false;
  for(String part:parts)if(!part.matches("[A-Za-z0-9][A-Za-z0-9_.-]{0,99}")||part.contains(".."))return false;
  return true;
 }
 static void exportLegacy(ZipOutputStream out,File dir,String prefix)throws Exception{
  File[] files=dir.listFiles();if(files==null)return;
  for(File child:files){String name=prefix+child.getName();if(child.isDirectory())exportLegacy(out,child,name+"/");else if(legacyEntry(name)){
   out.putNextEntry(new ZipEntry(name));try(InputStream in=new FileInputStream(child)){transfer(in,out,MAX_FILE);}out.closeEntry();
  }}
 }
 static void keepLegacy(File stage,File root)throws Exception{
  File from=new File(stage,LEGACY_ARCHIVE);if(!from.isDirectory())return;
  File to=new File(root,LEGACY_ARCHIVE),prev=new File(root,LEGACY_ARCHIVE+"-previous");
  if(prev.exists())removeTree(prev);
  if(to.exists()&&!to.renameTo(prev))throw new IOException("Претходните дополнителни записи не може да се зачуваат.");
  // Cache and files share app storage; fall back by leaving staged data intact if move fails.
  if(!from.renameTo(to)){if(prev.exists())prev.renameTo(to);throw new IOException("Дополнителните записи од бекапот не се вратија.");}
  removeTree(prev);
 }
 static String stageArchive(Context c,InputStream input,File stage)throws Exception{removeTree(stage);if(!stage.mkdirs())throw new IOException("Нема простор за враќање на бекапот.");long total=0;int count=0;java.util.Set<String> seen=new java.util.HashSet<>();try(ZipInputStream in=new ZipInputStream(input)){ZipEntry e;while((e=in.getNextEntry())!=null){String name=e.getName();if(e.isDirectory())continue;if(!seen.add(name)||++count>50000)throw new IOException("Невалидна архива.");File f;if(name.equals("state.json")||name.equals("gps.json"))f=new File(stage,name);else if(name.startsWith("documents/")){String id=name.substring(10);file(c,id);File dir=new File(stage,"documents");if(!dir.exists()&&!dir.mkdirs())throw new IOException("Нема простор.");f=new File(dir,id);}else if(legacyEntry(name)){f=new File(new File(stage,LEGACY_ARCHIVE),name);File parent=f.getParentFile();if(!parent.isDirectory()&&!parent.mkdirs())throw new IOException("Нема простор за дополнителните записи.");}else throw new IOException("Непозната содржина во бекапот.");try(OutputStream out=new FileOutputStream(f)){transfer(in,out,name.endsWith(".json")?16L*1024*1024:MAX_FILE);}total+=f.length();if(total>MAX_ARCHIVE)throw new IOException("Бекапот е поголем од 1 GB.");in.closeEntry();}}
  File stateFile=new File(stage,"state.json");if(!stateFile.isFile())throw new IOException("Во бекапот нема записи.");String text=new String(java.nio.file.Files.readAllBytes(stateFile.toPath()),StandardCharsets.UTF_8);JSONObject s=new JSONObject(text);if(!"workfashion-personal-time".equals(s.optString("appId"))||s.optInt("schemaVersion")!=1)throw new IOException("Ова не е WFAG бекап.");if(s.has("warehouseLog")&&!available(c,s.getJSONObject("warehouseLog"),stage))throw new IOException("Бекапот содржи оштетен или недостасувачки документ.");return text;
 }
 static void installArchive(Context c,File stage)throws Exception{File dir=new File(stage,"documents");File[] files=dir.listFiles();if(files!=null)for(File f:files){File dest=file(c,f.getName());if(dest.exists()){if(!hash(dest).equals(hash(f)))throw new IOException("Конфликт на документ. Ништо не е препишано.");continue;}File temp=new File(directory(c),f.getName()+".part");try(InputStream in=new FileInputStream(f);FileOutputStream out=new FileOutputStream(temp)){transfer(in,out,MAX_FILE);out.getFD().sync();}if(!temp.renameTo(dest))throw new IOException("Документот не се врати.");}File gps=new File(stage,"gps.json");if(gps.isFile())RouteTrackingService.importArchive(c,new String(java.nio.file.Files.readAllBytes(gps.toPath()),StandardCharsets.UTF_8));keepLegacy(stage,c.getFilesDir());}
 static void removeTree(File f){File[] children=f.listFiles();if(children!=null)for(File c:children)removeTree(c);f.delete();}
}
