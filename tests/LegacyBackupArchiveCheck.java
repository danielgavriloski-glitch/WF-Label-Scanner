package mk.workfashion.personal;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.HashMap;
import java.util.Map;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

/** Host regression for archive parsing; does not require Android Context or real records. */
public class LegacyBackupArchiveCheck {
    public static void main(String[] args) throws Exception {
        File base=Files.createTempDirectory("wfag-legacy-zip").toFile();
        File stage=new File(base,"stage"), storage=new File(base,"storage");
        if(!storage.mkdir())throw new IOException("Could not create storage");
        String state="{\"appId\":\"workfashion-personal-time\",\"schemaVersion\":1,\"records\":{}}";
        Map<String,String> extras=Map.of(
                "notifications.json","{\"test\":\"notification history\"}",
                "backup-info.json","{\"format\":\"wfag-full-backup\",\"version\":2}",
                "extras/legacy-gps/session.json","{\"test\":\"kept without activating GPS\"}");
        try {
            String restored=Documents.stageArchive(null,new ByteArrayInputStream(archive(state,extras)),stage);
            if(!state.equals(restored))throw new AssertionError("Changed the original backup state");
            Documents.keepLegacy(stage,storage);
            ByteArrayOutputStream bytes=new ByteArrayOutputStream();
            try(ZipOutputStream out=new ZipOutputStream(bytes)){
                Documents.exportLegacy(out,new File(storage,Documents.LEGACY_ARCHIVE),"");
            }
            Map<String,String> got=new HashMap<>();
            try(ZipInputStream in=new ZipInputStream(new ByteArrayInputStream(bytes.toByteArray()))){
                for(var e=in.getNextEntry();e!=null;e=in.getNextEntry()){
                    got.put(e.getName(),new String(in.readAllBytes(),java.nio.charset.StandardCharsets.UTF_8));
                }
            }
            if(!extras.equals(got))throw new AssertionError("Legacy extra records were not preserved");
            for(String invalid:new String[]{"extras/../escape","extras//invalid","other.json"}){
                try {
                    Documents.stageArchive(null,new ByteArrayInputStream(archive(state,Map.of(invalid,"blocked"))),stage);
                    throw new AssertionError("Unexpected entry allowed: "+invalid);
                } catch(IOException expected) {
                    if(!"Непозната содржина во бекапот.".equals(expected.getMessage())) throw expected;
                }
            }
            System.out.println("WFAG_LEGACY_BACKUP_OK: v2 ZIP extras accepted, kept and re-exported; unsafe and unknown entries rejected");
        } finally {
            Documents.removeTree(base);
        }
    }

    private static byte[] archive(String state,Map<String,String> entries)throws Exception {
        ByteArrayOutputStream bytes=new ByteArrayOutputStream();
        try(ZipOutputStream out=new ZipOutputStream(bytes)){
            Documents.putText(out,"state.json",state);
            for(var e:entries.entrySet())Documents.putText(out,e.getKey(),e.getValue());
        }
        return bytes.toByteArray();
    }
}
